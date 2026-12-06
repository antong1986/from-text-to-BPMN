import { randomBytes } from "node:crypto";
import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  buildOnePlatCheckoutPayload,
  isAllowedOnePlatPaymentUrl,
  isOnePlatPaidStatus,
  ONEPLAT_PREMIUM_AMOUNT,
  parseOnePlatCheckoutResponse,
  parseOnePlatWebhook,
  verifyOnePlatWebhookSignature,
} from "../lib/oneplat";
import {
  buildLemonSqueezyCheckoutPayload,
  isAllowedLemonSqueezyCheckoutUrl,
  parseLemonSqueezySubscription,
  parseLemonSqueezyWebhook,
  verifyLemonSqueezySignature,
  type LemonSqueezySubscriptionSnapshot,
  type LemonSqueezyWebhookResult,
} from "../lib/lemonsqueezy";
import type { AppUser } from "../types/app-user";

const router: IRouter = Router();
const ONEPLAT_CREATE_PAYMENT_URL = "https://1plat.cash/api/merchant/order/create/by-api";
const LEMON_SQUEEZY_API_BASE = "https://api.lemonsqueezy.com/v1";
const LEMON_SQUEEZY_PREMIUM_PRICE_CENTS = 999;
const PREMIUM_AMOUNT = String(ONEPLAT_PREMIUM_AMOUNT);
const PREMIUM_CURRENCY = "RUB";
const PAYMENT_REQUEST_TIMEOUT_MS = 15_000;
const LEMON_STORE_CACHE_MS = 30 * 60 * 1000;

type OnePlatConfig = {
  shopId: string;
  secretKey: string;
};

type LemonSqueezyConfig = {
  apiKey: string;
  variantId: string;
};

type LemonSqueezyWebhookConfig = {
  apiKey: string;
  webhookSecret: string;
  variantId: string;
};

type LemonSqueezyJsonApiResponse = {
  data?: unknown;
};

function getOnePlatConfig(): OnePlatConfig | null {
  const shopId = process.env.ONEPLAT_SHOP_ID?.trim();
  const secretKey = process.env.ONEPLAT_SECRET_KEY?.trim();
  if (
    !shopId ||
    !/^\d{1,16}$/.test(shopId) ||
    !Number.isSafeInteger(Number(shopId)) ||
    Number(shopId) <= 0 ||
    !secretKey
  ) {
    return null;
  }
  return { shopId, secretKey };
}

function getLemonResourceId(value: unknown): string | null {
  const id = typeof value === "number" && Number.isSafeInteger(value)
    ? String(value)
    : typeof value === "string"
      ? value.trim()
      : "";
  return /^\d{1,32}$/.test(id) &&
      Number.isSafeInteger(Number(id)) &&
      Number(id) > 0
    ? id
    : null;
}

function getLemonSqueezyConfig(): LemonSqueezyConfig | null {
  const apiKey = process.env.LEMON_SQUEEZY_API_KEY?.trim();
  const variantId = getLemonResourceId(process.env.LEMON_SQUEEZY_VARIANT_ID);
  if (!apiKey || !variantId) return null;
  return { apiKey, variantId };
}

function getLemonSqueezyWebhookConfig(): LemonSqueezyWebhookConfig | null {
  const apiKey = process.env.LEMON_SQUEEZY_API_KEY?.trim();
  const webhookSecret = process.env.LEMON_SQUEEZY_WEBHOOK_SECRET;
  const variantId = getLemonResourceId(process.env.LEMON_SQUEEZY_VARIANT_ID);
  if (!apiKey || !webhookSecret?.trim() || !variantId) return null;
  return { apiKey, webhookSecret, variantId };
}

function getString(value: unknown, maxLength = 2048): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

async function requestLemonSqueezyJson(
  path: string,
  apiKey: string,
  body?: unknown,
): Promise<LemonSqueezyJsonApiResponse> {
  const response = await fetch(`${LEMON_SQUEEZY_API_BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Accept: "application/vnd.api+json",
      Authorization: `Bearer ${apiKey}`,
      ...(body === undefined ? {} : { "Content-Type": "application/vnd.api+json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(PAYMENT_REQUEST_TIMEOUT_MS),
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Lemon Squeezy returned non-JSON status ${response.status}`);
  }
  if (!response.ok || !asRecord(payload)) {
    throw new Error(`Lemon Squeezy request failed with status ${response.status}`);
  }
  return payload as LemonSqueezyJsonApiResponse;
}

let cachedLemonStore:
  | { variantId: string; storeId: string; expiresAt: number }
  | undefined;

async function resolveLemonSqueezyStoreId(
  config: LemonSqueezyConfig,
): Promise<string> {
  const variantResponse = await requestLemonSqueezyJson(
    `/variants/${encodeURIComponent(config.variantId)}`,
    config.apiKey,
  );
  const variant = asRecord(variantResponse.data);
  const variantAttributes = asRecord(variant?.attributes);
  const productId = getLemonResourceId(variantAttributes?.product_id);
  if (variant?.type !== "variants" || variant?.id !== config.variantId || !productId) {
    throw new Error("The configured Lemon Squeezy ID did not resolve to a product variant");
  }
  const variantPriceCents = Number(variantAttributes?.price);
  if (variantPriceCents !== LEMON_SQUEEZY_PREMIUM_PRICE_CENTS) {
    throw new Error(
      `The Lemon Squeezy variant must be priced at ${LEMON_SQUEEZY_PREMIUM_PRICE_CENTS} USD cents; received ${variantPriceCents}`,
    );
  }
  if (
    cachedLemonStore?.variantId === config.variantId &&
    cachedLemonStore.expiresAt > Date.now()
  ) {
    return cachedLemonStore.storeId;
  }

  const productResponse = await requestLemonSqueezyJson(
    `/products/${encodeURIComponent(productId)}`,
    config.apiKey,
  );
  const product = asRecord(productResponse.data);
  const productAttributes = asRecord(product?.attributes);
  const storeId = getLemonResourceId(productAttributes?.store_id);
  if (product?.type !== "products" || !storeId) {
    throw new Error("Lemon Squeezy did not return the variant's store ID");
  }

  const storeResponse = await requestLemonSqueezyJson(
    `/stores/${encodeURIComponent(storeId)}`,
    config.apiKey,
  );
  const store = asRecord(storeResponse.data);
  const storeAttributes = asRecord(store?.attributes);
  if (store?.type !== "stores" || storeAttributes?.currency !== "USD") {
    throw new Error("The configured Lemon Squeezy variant must belong to a USD store");
  }

  cachedLemonStore = {
    variantId: config.variantId,
    storeId,
    expiresAt: Date.now() + LEMON_STORE_CACHE_MS,
  };
  return storeId;
}

type FulfillmentResult =
  | "paid"
  | "already-paid"
  | "not-found"
  | "not-oneplat"
  | "invalid-order";

type LemonSqueezyFulfillmentResult = "paid" | "already-processed" | "user-not-found";
type LemonSqueezySubscriptionUpdateResult = {
  status: "updated" | "already-processed" | "stale" | "user-not-found" | "subscription-mismatch";
  userId: number | null;
};
type LemonSqueezySubscriptionUserRow = {
  id: number;
  lemon_squeezy_subscription_id: string | null;
  lemon_squeezy_subscription_updated_at: Date | string | null;
};
type DatabaseClient = {
  query(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
  release(): void;
};

async function grantPremiumForOrder(
  orderId: string,
  notifiedUserId: number,
  amount: number,
  paymentId: string | null,
): Promise<FulfillmentResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const orderResult = await client.query(
      `SELECT user_id, amount, currency, provider, provider_reference, status
       FROM payment_orders WHERE order_id = $1 FOR UPDATE`,
      [orderId],
    );
    const order = orderResult.rows[0] as
      | {
          user_id: number;
          amount: string | number;
          currency: string;
          provider: string;
          provider_reference: string | null;
          status: string;
        }
      | undefined;
    if (!order) {
      await client.query("ROLLBACK");
      return "not-found";
    }
    if (order.provider !== "1plat") {
      await client.query("ROLLBACK");
      return "not-oneplat";
    }
    if (
      order.user_id !== notifiedUserId ||
      Number(order.amount) !== ONEPLAT_PREMIUM_AMOUNT ||
      amount !== ONEPLAT_PREMIUM_AMOUNT ||
      order.currency !== PREMIUM_CURRENCY ||
      (order.provider_reference && paymentId &&
        order.provider_reference !== paymentId)
    ) {
      await client.query("ROLLBACK");
      return "invalid-order";
    }
    if (order.status === "paid") {
      await client.query("COMMIT");
      return "already-paid";
    }
    if (order.status !== "pending") {
      await client.query("ROLLBACK");
      return "invalid-order";
    }

    const userResult = await client.query(
      `UPDATE users
       SET is_premium = true, premium_until = CURRENT_TIMESTAMP + INTERVAL '30 days'
       WHERE id = $1
       RETURNING id`,
      [order.user_id],
    );
    if (userResult.rowCount !== 1) {
      throw new Error(`Payment order ${orderId} references a missing user`);
    }

    await client.query(
      `UPDATE payment_orders
       SET status = 'paid',
           provider_reference = COALESCE(provider_reference, $2),
           paid_at = CURRENT_TIMESTAMP
       WHERE order_id = $1`,
      [orderId, paymentId],
    );
    await client.query("COMMIT");
    return "paid";
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function grantPremiumForLemonSqueezyOrder(
  orderId: string,
  userId: number,
): Promise<LemonSqueezyFulfillmentResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const userResult = await client.query(
      "SELECT id FROM users WHERE id = $1 FOR UPDATE",
      [userId],
    );
    if (!userResult.rows[0]) {
      await client.query("ROLLBACK");
      return "user-not-found";
    }

    const eventResult = await client.query(
      `INSERT INTO lemon_squeezy_webhook_events (order_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (order_id) DO NOTHING
       RETURNING order_id`,
      [orderId, userId],
    );
    if (!eventResult.rows[0]) {
      await client.query("COMMIT");
      return "already-processed";
    }

    const premiumResult = await client.query(
      `UPDATE users
       SET is_premium = CASE
             WHEN lemon_squeezy_subscription_id IS NULL THEN true
             ELSE is_premium
           END,
           premium_until = CASE
             WHEN lemon_squeezy_subscription_id IS NULL
               THEN CURRENT_TIMESTAMP + INTERVAL '30 days'
             ELSE premium_until
           END
       WHERE id = $1
       RETURNING id`,
      [userId],
    );
    if (!premiumResult.rows[0]) {
      throw new Error(`Lemon Squeezy order ${orderId} references a missing user`);
    }
    await client.query("COMMIT");
    return "paid";
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function lockLemonSqueezySubscriptionUser(
  client: DatabaseClient,
  subscriptionId: string,
  notifiedUserId: number | null,
): Promise<LemonSqueezySubscriptionUserRow | null | "mismatch"> {
  const result = await client.query(
    `SELECT id, lemon_squeezy_subscription_id,
            lemon_squeezy_subscription_updated_at
     FROM users
     WHERE lemon_squeezy_subscription_id = $1
        OR ($2::integer IS NOT NULL AND id = $2)
     FOR UPDATE`,
    [subscriptionId, notifiedUserId],
  );
  if (result.rows.length > 1) return "mismatch";
  const user = result.rows[0] as LemonSqueezySubscriptionUserRow | undefined;
  if (!user || (notifiedUserId !== null && user.id !== notifiedUserId)) {
    return user ? "mismatch" : null;
  }
  return user;
}

function isStaleSubscriptionEvent(
  storedUpdatedAt: Date | string | null,
  incomingUpdatedAt: string | null,
): boolean {
  if (!storedUpdatedAt || !incomingUpdatedAt) return false;
  const storedTimestamp = storedUpdatedAt instanceof Date
    ? storedUpdatedAt.getTime()
    : Date.parse(storedUpdatedAt);
  const incomingTimestamp = Date.parse(incomingUpdatedAt);
  return Number.isFinite(storedTimestamp) &&
    Number.isFinite(incomingTimestamp) &&
    incomingTimestamp <= storedTimestamp;
}

async function applyLemonSqueezySubscriptionCreated(
  webhook: Extract<LemonSqueezyWebhookResult, { kind: "subscription_created" }>,
): Promise<LemonSqueezySubscriptionUpdateResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = await lockLemonSqueezySubscriptionUser(
      client,
      webhook.subscriptionId,
      webhook.userId,
    );
    if (!user) {
      await client.query("ROLLBACK");
      return { status: "user-not-found", userId: null };
    }
    if (user === "mismatch") {
      await client.query("ROLLBACK");
      return { status: "subscription-mismatch", userId: webhook.userId };
    }
    if (
      user.lemon_squeezy_subscription_id === webhook.subscriptionId &&
      isStaleSubscriptionEvent(
        user.lemon_squeezy_subscription_updated_at,
        webhook.updatedAt,
      )
    ) {
      await client.query("COMMIT");
      return { status: "stale", userId: user.id };
    }
    await client.query(
      `UPDATE users
       SET is_premium = true,
           premium_until = $2,
           lemon_squeezy_subscription_id = $3,
           lemon_squeezy_subscription_updated_at = COALESCE($4, CURRENT_TIMESTAMP)
       WHERE id = $1`,
      [user.id, webhook.renewsAt, webhook.subscriptionId, webhook.updatedAt],
    );
    await client.query("COMMIT");
    return { status: "updated", userId: user.id };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function applyLemonSqueezySubscriptionPayment(
  webhook: Extract<LemonSqueezyWebhookResult, { kind: "subscription_payment_success" }>,
  subscription: LemonSqueezySubscriptionSnapshot,
): Promise<LemonSqueezySubscriptionUpdateResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const eventKey = `subscription-invoice:${webhook.invoiceId}`;
    const existingEvent = await client.query(
      `SELECT user_id FROM lemon_squeezy_webhook_events
       WHERE order_id = $1`,
      [eventKey],
    );
    if (existingEvent.rows[0]) {
      await client.query("COMMIT");
      return {
        status: "already-processed",
        userId: Number(existingEvent.rows[0].user_id),
      };
    }
    const user = await lockLemonSqueezySubscriptionUser(
      client,
      webhook.subscriptionId,
      webhook.userId,
    );
    if (!user) {
      await client.query("ROLLBACK");
      return { status: "user-not-found", userId: null };
    }
    if (
      user === "mismatch" ||
      (user.lemon_squeezy_subscription_id !== null &&
        user.lemon_squeezy_subscription_id !== webhook.subscriptionId)
    ) {
      await client.query("ROLLBACK");
      return { status: "subscription-mismatch", userId: webhook.userId };
    }
    const eventResult = await client.query(
      `INSERT INTO lemon_squeezy_webhook_events (order_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (order_id) DO NOTHING
       RETURNING order_id`,
      [eventKey, user.id],
    );
    if (!eventResult.rows[0]) {
      await client.query("COMMIT");
      return { status: "already-processed", userId: user.id };
    }
    await client.query(
      `UPDATE users
       SET is_premium = true,
           premium_until = $2,
           lemon_squeezy_subscription_id = $3,
           lemon_squeezy_subscription_updated_at = COALESCE($4, CURRENT_TIMESTAMP)
       WHERE id = $1`,
      [
        user.id,
        subscription.renewsAt,
        webhook.subscriptionId,
        subscription.updatedAt,
      ],
    );
    await client.query("COMMIT");
    return { status: "updated", userId: user.id };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function applyLemonSqueezySubscriptionExpired(
  webhook: Extract<LemonSqueezyWebhookResult, { kind: "subscription_expired" }>,
): Promise<LemonSqueezySubscriptionUpdateResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = await lockLemonSqueezySubscriptionUser(
      client,
      webhook.subscriptionId,
      webhook.userId,
    );
    if (!user) {
      await client.query("ROLLBACK");
      return { status: "user-not-found", userId: null };
    }
    if (
      user === "mismatch" ||
      user.lemon_squeezy_subscription_id !== webhook.subscriptionId
    ) {
      await client.query("ROLLBACK");
      return { status: "subscription-mismatch", userId: webhook.userId };
    }
    if (
      isStaleSubscriptionEvent(
        user.lemon_squeezy_subscription_updated_at,
        webhook.updatedAt,
      )
    ) {
      await client.query("COMMIT");
      return { status: "stale", userId: user.id };
    }
    await client.query(
      `UPDATE users
       SET is_premium = false,
           premium_until = COALESCE($2, premium_until),
           lemon_squeezy_subscription_updated_at = COALESCE($3, CURRENT_TIMESTAMP)
       WHERE id = $1 AND lemon_squeezy_subscription_id = $4`,
      [user.id, webhook.endsAt, webhook.updatedAt, webhook.subscriptionId],
    );
    await client.query("COMMIT");
    return { status: "updated", userId: user.id };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function sendWebhookOk(res: import("express").Response): void {
  res.status(200).type("text/plain").send("OK");
}

async function getLemonSqueezySubscriptionSnapshot(
  subscriptionId: string,
  config: LemonSqueezyWebhookConfig,
): Promise<LemonSqueezySubscriptionSnapshot> {
  const response = await requestLemonSqueezyJson(
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    config.apiKey,
  );
  const subscription = parseLemonSqueezySubscription(
    response,
    subscriptionId,
    config.variantId,
  );
  if (!subscription) {
    throw new Error("Lemon Squeezy returned an invalid or inactive subscription");
  }
  return subscription;
}

async function getProcessedLemonSqueezyInvoiceUserId(
  invoiceId: string,
): Promise<number | null> {
  const result = await pool.query(
    `SELECT user_id FROM lemon_squeezy_webhook_events
     WHERE order_id = $1`,
    [`subscription-invoice:${invoiceId}`],
  );
  const userId = Number(result.rows[0]?.user_id);
  return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}

router.post("/payment/create", async (req, res): Promise<void> => {
  if (!req.isAuthenticated?.() || !req.user) {
    res.status(401).json({ error: "Требуется авторизация." });
    return;
  }
  const requestedProvider: unknown = req.body?.provider ?? "lemonsqueezy";
  if (requestedProvider !== "lemonsqueezy") {
    res.status(400).json({
      error: "Сейчас доступна только оплата через Lemon Squeezy.",
    });
    return;
  }
  const provider = "lemonsqueezy";

  if (provider === "lemonsqueezy") {
    const lemonConfig = getLemonSqueezyConfig();
    if (!lemonConfig) {
      const environmentDiagnostics = {
        provider,
        lemonSqueezyApiKeyPresent: Boolean(
          process.env.LEMON_SQUEEZY_API_KEY?.trim(),
        ),
        lemonSqueezyVariantIdPresent: Boolean(
          process.env.LEMON_SQUEEZY_VARIANT_ID?.trim(),
        ),
        lemonSqueezyVariantIdNumeric: /^\d+$/.test(
          process.env.LEMON_SQUEEZY_VARIANT_ID?.trim() ?? "",
        ),
      };
      console.error("[Payment configuration missing]", environmentDiagnostics);
      req.log.error(
        environmentDiagnostics,
        "Lemon Squeezy payment configuration is missing or invalid",
      );
      res.status(503).json({
        error: "Lemon Squeezy не настроен. Проверьте API key и variant ID.",
      });
      return;
    }

    const user = req.user as AppUser;
    try {
      const storeId = await resolveLemonSqueezyStoreId(lemonConfig);
      const checkoutPayload = buildLemonSqueezyCheckoutPayload({
        storeId,
        variantId: lemonConfig.variantId,
        userId: user.id,
        email: user.email,
      });
      const checkoutResponse = await requestLemonSqueezyJson(
        "/checkouts",
        lemonConfig.apiKey,
        checkoutPayload,
      );
      const checkout = asRecord(checkoutResponse.data);
      const checkoutAttributes = asRecord(checkout?.attributes);
      const checkoutUrl = checkoutAttributes?.url;
      if (
        checkout?.type !== "checkouts" ||
        !isAllowedLemonSqueezyCheckoutUrl(checkoutUrl)
      ) {
        throw new Error("Lemon Squeezy did not return a valid checkout URL");
      }
      res.json({ url: checkoutUrl, provider: "lemonsqueezy" });
    } catch (error) {
      req.log.error(
        {
          userId: user.id,
          error: error instanceof Error ? error.message : String(error),
        },
        "Lemon Squeezy checkout creation failed",
      );
      res.status(502).json({
        error: "Не удалось создать платёжную ссылку Lemon Squeezy. Попробуйте позже.",
      });
    }
    return;
  }

  /* // TODO: restore currency selector when SBP is added
  const config = getOnePlatConfig();
  if (!config) {
    const environmentDiagnostics = {
      provider,
      onePlatShopIdPresent: Boolean(process.env.ONEPLAT_SHOP_ID?.trim()),
      onePlatShopIdNumeric: /^\d+$/.test(process.env.ONEPLAT_SHOP_ID?.trim() ?? ""),
      onePlatSecretPresent: Boolean(process.env.ONEPLAT_SECRET_KEY?.trim()),
    };
    req.log.error(
      environmentDiagnostics,
      "1plat payment configuration is missing or invalid",
    );
    res.status(503).json({
      error: "Оплата через СБП временно недоступна.",
    });
    return;
  }

  const user = req.user as AppUser;
  const orderId = (
    BigInt(`0x${randomBytes(8).toString("hex")}`) % 900_000_000_000_000n +
    100_000_000_000_000n
  ).toString();
  let orderCreated = false;
  let definitiveProviderFailure = false;
  let providerStatus: number | null = null;
  try {
    await pool.query(
      `INSERT INTO payment_orders (order_id, user_id, amount, currency, provider)
       VALUES ($1, $2, $3, $4, '1plat')`,
      [orderId, user.id, PREMIUM_AMOUNT, PREMIUM_CURRENCY],
    );
    orderCreated = true;

    const response = await fetch(
      ONEPLAT_CREATE_PAYMENT_URL,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-shop": config.shopId,
          "x-secret": config.secretKey,
        },
        body: JSON.stringify(buildOnePlatCheckoutPayload({
          orderId,
          userId: user.id,
          email: user.email,
        })),
        signal: AbortSignal.timeout(PAYMENT_REQUEST_TIMEOUT_MS),
      },
    );
    providerStatus = response.status;
    definitiveProviderFailure =
      response.status >= 400 && response.status < 500;
    const payload: unknown = await response.json().catch(() => null);
    const responseRecord = asRecord(payload);
    definitiveProviderFailure ||= response.ok && responseRecord?.success === 0;
    const checkout = parseOnePlatCheckoutResponse(payload);
    if (!response.ok || !checkout) {
      throw new Error("1plat returned an invalid checkout response");
    }
    if (checkout.providerReference) {
      await pool.query(
        `UPDATE payment_orders
         SET provider_reference = $2
         WHERE order_id = $1 AND provider = '1plat' AND status = 'pending'`,
        [orderId, checkout.providerReference],
      );
    }
    res.json({ url: checkout.url, orderId, provider: "1plat" });
  } catch (error) {
    req.log.error({
      orderId,
      userId: user.id,
      providerStatus,
      error: error instanceof Error ? error.message : String(error),
    }, "1plat payment invoice creation failed");
    if (orderCreated && definitiveProviderFailure) {
      await pool.query(
        `UPDATE payment_orders SET status = 'failed'
         WHERE order_id = $1 AND status = 'pending'`,
        [orderId],
      ).catch((dbError) => {
        req.log.error({ orderId, error: dbError }, "Could not mark failed 1plat payment order");
      });
    }
    const statusCode = !orderCreated && providerStatus === null
      ? 500
      : providerStatus !== null && providerStatus >= 400 && providerStatus < 500
        ? 400
        : 502;
    res.status(statusCode).json({
      error: "Не удалось создать счёт СБП. Попробуйте позже.",
    });
  }
  */
});

// Keep the signed 1plat webhook active to settle invoices created before SBP checkout was paused.
router.post("/payment/webhook", async (req, res): Promise<void> => {
  const config = getOnePlatConfig();
  if (!config) {
    req.log.error("1plat webhook received while payment configuration is missing");
    res.status(503).type("text/plain").send("Payment integration is not configured");
    return;
  }
  if (!verifyOnePlatWebhookSignature(req.body, config.secretKey)) {
    req.log.warn("Rejected invalid 1plat webhook signature");
    res.status(401).type("text/plain").send("Invalid payment signature");
    return;
  }
  const notification = parseOnePlatWebhook(req.body);
  if (!notification) {
    res.status(400).type("text/plain").send("Invalid notification");
    return;
  }
  if (
    notification.amount !== ONEPLAT_PREMIUM_AMOUNT ||
    (notification.shopId !== null && notification.shopId !== config.shopId)
  ) {
    req.log.warn(
      { orderId: notification.orderId },
      "Rejected 1plat payment callback with mismatched details",
    );
    res.status(401).type("text/plain").send("Invalid payment signature or details");
    return;
  }

  if (!isOnePlatPaidStatus(notification.status)) {
    sendWebhookOk(res);
    return;
  }

  try {
    const result = await grantPremiumForOrder(
      notification.orderId,
      notification.userId,
      notification.amount,
      notification.paymentId,
    );
    if (result === "not-found" || result === "not-oneplat" || result === "invalid-order") {
      req.log.warn(
        { orderId: notification.orderId, userId: notification.userId, result },
        "1plat payment callback has no matching pending order",
      );
      res.status(404).type("text/plain").send("Order not found");
      return;
    }
    sendWebhookOk(res);
  } catch (error) {
    req.log.error(
      {
        orderId: notification.orderId,
        error: error instanceof Error ? error.message : String(error),
      },
      "1plat payment webhook processing failed",
    );
    res.status(503).type("text/plain").send("Temporary payment processing error");
  }
});

router.post("/payment/webhook-lemonsqueezy", async (req, res): Promise<void> => {
  const config = getLemonSqueezyWebhookConfig();
  if (!config) {
    req.log.error("Lemon Squeezy webhook received while webhook configuration is missing");
    res.status(503).type("text/plain").send("Payment integration is not configured");
    return;
  }

  if (!Buffer.isBuffer(req.body)) {
    res.status(400).type("text/plain").send("Expected raw JSON webhook body");
    return;
  }

  const signature = req.get("X-Signature") ?? undefined;
  if (!verifyLemonSqueezySignature(req.body, signature, config.webhookSecret)) {
    req.log.warn("Rejected invalid Lemon Squeezy webhook signature");
    res.status(401).type("text/plain").send("Invalid signature");
    return;
  }

  const webhook = parseLemonSqueezyWebhook(req.body, config.variantId);
  const eventLog = {
    event_name: webhook.eventName,
    user_id: webhook.userId,
    status: webhook.status,
  };
  req.log.info(eventLog, "Received Lemon Squeezy webhook event");
  if (webhook.kind === "invalid") {
    req.log.warn({ ...eventLog, reason: webhook.reason }, "Rejected malformed Lemon Squeezy webhook");
    res.status(400).type("text/plain").send("Invalid webhook payload");
    return;
  }
  if (webhook.kind === "ignored") {
    req.log.info({ ...eventLog, reason: webhook.reason }, "Acknowledged unrelated Lemon Squeezy event");
    sendWebhookOk(res);
    return;
  }

  try {
    if (webhook.kind === "order_created") {
      const result = await grantPremiumForLemonSqueezyOrder(webhook.orderId, webhook.userId);
      req.log.info(
        { ...eventLog, result },
        "Processed Lemon Squeezy order webhook",
      );
      if (result === "user-not-found") {
        req.log.warn(
          { orderId: webhook.orderId, user_id: webhook.userId },
          "Lemon Squeezy order references a missing user",
        );
        res.status(404).type("text/plain").send("User not found");
        return;
      }
      sendWebhookOk(res);
      return;
    }

    let result: LemonSqueezySubscriptionUpdateResult;
    if (webhook.kind === "subscription_created") {
      result = await applyLemonSqueezySubscriptionCreated(webhook);
    } else if (webhook.kind === "subscription_payment_success") {
      const processedUserId = await getProcessedLemonSqueezyInvoiceUserId(
        webhook.invoiceId,
      );
      if (processedUserId !== null) {
        req.log.info(
          {
            ...eventLog,
            user_id: processedUserId,
            result: "already-processed",
            subscription_id: webhook.subscriptionId,
          },
          "Acknowledged duplicate Lemon Squeezy subscription invoice",
        );
        sendWebhookOk(res);
        return;
      }
      const subscription = await getLemonSqueezySubscriptionSnapshot(
        webhook.subscriptionId,
        config,
      );
      result = await applyLemonSqueezySubscriptionPayment(webhook, subscription);
    } else {
      result = await applyLemonSqueezySubscriptionExpired(webhook);
    }

    req.log.info(
      {
        event_name: webhook.eventName,
        user_id: result.userId ?? webhook.userId,
        status: webhook.status,
        result: result.status,
        subscription_id: webhook.subscriptionId,
      },
      "Processed Lemon Squeezy subscription webhook",
    );
    if (result.status === "user-not-found") {
      req.log.warn(
        { ...eventLog, subscription_id: webhook.subscriptionId },
        "Lemon Squeezy subscription references a missing user",
      );
      res.status(404).type("text/plain").send("User not found");
      return;
    }
    if (result.status === "subscription-mismatch") {
      req.log.warn(
        {
          ...eventLog,
          subscription_id: webhook.subscriptionId,
          result: result.status,
        },
        "Lemon Squeezy subscription webhook did not match the stored user subscription",
      );
    }
    sendWebhookOk(res);
  } catch (error) {
    req.log.error(
      {
        ...eventLog,
        orderId: webhook.kind === "order_created" ? webhook.orderId : undefined,
        subscriptionId: webhook.kind === "order_created" ? undefined : webhook.subscriptionId,
        error: error instanceof Error ? error.message : String(error),
      },
      "Lemon Squeezy webhook processing failed",
    );
    res.status(503).type("text/plain").send("Temporary payment processing error");
  }
});

export default router;
