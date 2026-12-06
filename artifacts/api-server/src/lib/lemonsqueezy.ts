import { createHmac, timingSafeEqual } from "node:crypto";

type JsonObject = Record<string, unknown>;

export type LemonSqueezyWebhookResult =
  | {
      kind: "ignored";
      eventName: string;
      reason: string;
      status: string | null;
      userId: number | null;
    }
  | {
      kind: "invalid";
      eventName: string | null;
      reason: string;
      status: string | null;
      userId: number | null;
    }
  | {
      kind: "order_created";
      eventName: "order_created";
      orderId: string;
      status: string | null;
      userId: number;
    }
  | {
      kind: "subscription_created";
      eventName: "subscription_created";
      renewsAt: string;
      status: string;
      subscriptionId: string;
      updatedAt: string | null;
      userId: number | null;
      variantId: string;
    }
  | {
      kind: "subscription_payment_success";
      eventName: "subscription_payment_success";
      invoiceId: string;
      status: "paid";
      subscriptionId: string;
      userId: number | null;
    }
  | {
      kind: "subscription_expired";
      endsAt: string | null;
      eventName: "subscription_expired";
      status: string;
      subscriptionId: string;
      updatedAt: string | null;
      userId: number | null;
      variantId: string;
    };

export type LemonSqueezySubscriptionSnapshot = {
  renewsAt: string;
  status: string;
  updatedAt: string | null;
  variantId: string;
};

function asObject(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function positiveResourceId(value: unknown): string | null {
  const id = typeof value === "number" && Number.isSafeInteger(value)
    ? String(value)
    : typeof value === "string"
      ? value
      : "";
  return /^\d{1,32}$/.test(id) &&
      Number.isSafeInteger(Number(id)) &&
      Number(id) > 0
    ? id
    : null;
}

function parseUserId(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  const idString = typeof value === "number" && Number.isSafeInteger(value)
    ? String(value)
    : typeof value === "string"
      ? value.trim()
      : "";
  if (!/^\d{1,10}$/.test(idString)) return undefined;
  const id = Number(idString);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function parseDate(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function statusString(value: unknown): string | null {
  return typeof value === "string" && value.trim()
    ? value.trim().toLowerCase()
    : null;
}

export function buildLemonSqueezyCheckoutPayload(input: {
  storeId: string;
  variantId: string;
  userId: number;
  email: string;
}) {
  const storeId = positiveResourceId(input.storeId);
  const variantId = positiveResourceId(input.variantId);
  if (!storeId || !variantId || !Number.isSafeInteger(input.userId) || input.userId <= 0) {
    throw new Error("Invalid Lemon Squeezy checkout identifiers");
  }

  const storeNumericId = Number(storeId);
  const variantNumericId = Number(variantId);
  return {
    data: {
      type: "checkouts",
      attributes: {
        store_id: storeNumericId,
        variant_id: variantNumericId,
        product_options: {
          enabled_variants: [variantNumericId],
        },
        checkout_data: {
          email: input.email,
          custom: {
            user_id: String(input.userId),
          },
        },
      },
      relationships: {
        store: {
          data: { type: "stores", id: storeId },
        },
        variant: {
          data: { type: "variants", id: variantId },
        },
      },
    },
  };
}

export function isAllowedLemonSqueezyCheckoutUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      (url.hostname === "lemonsqueezy.com" || url.hostname.endsWith(".lemonsqueezy.com"));
  } catch {
    return false;
  }
}

export function parseLemonSqueezySubscription(
  value: unknown,
  expectedSubscriptionId: string,
  expectedVariantId: string,
): LemonSqueezySubscriptionSnapshot | null {
  const data = asObject(asObject(value)?.data);
  const attributes = asObject(data?.attributes);
  const subscriptionId = positiveResourceId(data?.id);
  const variantId = positiveResourceId(attributes?.variant_id);
  const renewsAt = parseDate(attributes?.renews_at);
  const status = statusString(attributes?.status);
  if (
    data?.type !== "subscriptions" ||
    subscriptionId !== expectedSubscriptionId ||
    variantId !== expectedVariantId ||
    !renewsAt ||
    !status ||
    !["active", "on_trial", "past_due"].includes(status)
  ) {
    return null;
  }
  return {
    renewsAt,
    status,
    updatedAt: parseDate(attributes?.updated_at),
    variantId,
  };
}

export function verifyLemonSqueezySignature(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !/^[a-f\d]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(expected, received);
}

export function parseLemonSqueezyWebhook(
  rawBody: Buffer,
  expectedVariantId: string,
): LemonSqueezyWebhookResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return {
      kind: "invalid",
      eventName: null,
      reason: "Webhook body is not valid JSON",
      status: null,
      userId: null,
    };
  }

  const payload = asObject(parsed);
  const meta = asObject(payload?.meta);
  const eventName = meta?.event_name;
  if (typeof eventName !== "string") {
    return {
      kind: "invalid",
      eventName: null,
      reason: "Webhook event name is missing",
      status: null,
      userId: null,
    };
  }
  const data = asObject(payload?.data);
  const attributes = asObject(data?.attributes);
  const customData = asObject(meta?.custom_data);
  const userIdValue = customData?.user_id ?? customData?.userId;
  const userId = parseUserId(userIdValue);
  const status = statusString(attributes?.status);
  if (userId === undefined) {
    return {
      kind: "invalid",
      eventName,
      reason: "Webhook custom user ID is invalid",
      status,
      userId: null,
    };
  }

  if (eventName === "subscription_created" || eventName === "subscription_expired") {
    const subscriptionId = positiveResourceId(data?.id);
    const variantId = positiveResourceId(attributes?.variant_id);
    if (
      data?.type !== "subscriptions" ||
      !subscriptionId ||
      !variantId
    ) {
      return {
        kind: "invalid",
        eventName,
        reason: "Subscription data is invalid",
        status,
        userId: userId ?? null,
      };
    }
    if (variantId !== expectedVariantId) {
      return {
        kind: "ignored",
        eventName,
        reason: "Subscription does not use the configured Premium variant",
        status,
        userId: userId ?? null,
      };
    }
    const updatedAt = parseDate(attributes?.updated_at);
    if (eventName === "subscription_created") {
      const renewsAt = parseDate(attributes?.renews_at);
      if (!renewsAt || !status || !["active", "on_trial"].includes(status)) {
        return {
          kind: "invalid",
          eventName,
          reason: "Created subscription is missing a valid status or renews_at",
          status,
          userId: userId ?? null,
        };
      }
      return {
        kind: "subscription_created",
        eventName,
        renewsAt,
        status,
        subscriptionId,
        updatedAt,
        userId: userId ?? null,
        variantId,
      };
    }
    if (status !== "expired") {
      return {
        kind: "invalid",
        eventName,
        reason: "Expired subscription event does not have expired status",
        status,
        userId: userId ?? null,
      };
    }
    return {
      kind: "subscription_expired",
      endsAt: parseDate(attributes?.ends_at),
      eventName,
      status: status ?? "expired",
      subscriptionId,
      updatedAt,
      userId: userId ?? null,
      variantId,
    };
  }

  if (eventName === "subscription_payment_success") {
    const invoiceId = positiveResourceId(data?.id);
    const subscriptionId = positiveResourceId(attributes?.subscription_id);
    if (
      data?.type !== "subscription-invoices" ||
      !invoiceId ||
      !subscriptionId ||
      status !== "paid"
    ) {
      return {
        kind: "invalid",
        eventName,
        reason: "Successful subscription invoice data is invalid",
        status,
        userId: userId ?? null,
      };
    }
    return {
      kind: "subscription_payment_success",
      eventName,
      invoiceId,
      status,
      subscriptionId,
      userId: userId ?? null,
    };
  }

  if (eventName !== "order_created") {
    return {
      kind: "ignored",
      eventName,
      reason: `Unsupported event: ${eventName}`,
      status,
      userId: userId ?? null,
    };
  }

  const firstOrderItem = asObject(attributes?.first_order_item);
  const orderId = typeof data?.id === "string" || typeof data?.id === "number"
    ? String(data.id)
    : "";
  const variantId = positiveResourceId(firstOrderItem?.variant_id);
  if (
    data?.type !== "orders" ||
    !/^[\w-]{1,100}$/.test(orderId) ||
    !variantId ||
    status !== "paid"
  ) {
    return {
      kind: "invalid",
      eventName,
      reason: "Order data is invalid",
      status,
      userId: userId ?? null,
    };
  }
  if (variantId !== expectedVariantId) {
    return {
      kind: "ignored",
      eventName,
      reason: "Order does not contain the configured Premium variant",
      status,
      userId: userId ?? null,
    };
  }
  if (userId === null) {
    return {
      kind: "invalid",
      eventName,
      reason: "Order custom user ID is missing",
      status,
      userId: null,
    };
  }

  return { kind: "order_created", eventName, orderId, status, userId };
}
