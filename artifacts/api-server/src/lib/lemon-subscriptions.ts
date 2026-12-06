import { pool } from "@workspace/db";
import type {
  LemonSqueezySubscriptionSnapshot,
  LemonSqueezyWebhookResult,
} from "./lemonsqueezy";

export type LemonSqueezySubscriptionUpdateResult = {
  status: "updated" | "already-processed" | "stale" | "user-not-found" | "subscription-mismatch";
  userId: number | null;
};
type SubscriptionUserRow = {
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

async function lockSubscriptionUser(
  client: DatabaseClient,
  subscriptionId: string,
  notifiedUserId: number | null,
): Promise<SubscriptionUserRow | null | "mismatch"> {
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
  const user = result.rows[0] as SubscriptionUserRow | undefined;
  if (!user || (notifiedUserId !== null && user.id !== notifiedUserId)) {
    return user ? "mismatch" : null;
  }
  return user;
}

function isStaleEvent(
  storedUpdatedAt: Date | string | null,
  incomingUpdatedAt: string | null,
  ignoreEqual = true,
): boolean {
  if (!storedUpdatedAt || !incomingUpdatedAt) return false;
  const storedTimestamp = new Date(storedUpdatedAt).getTime();
  const incomingTimestamp = Date.parse(incomingUpdatedAt);
  return Number.isFinite(storedTimestamp) &&
    Number.isFinite(incomingTimestamp) &&
    (ignoreEqual ? incomingTimestamp <= storedTimestamp : incomingTimestamp < storedTimestamp);
}

export async function applyLemonSqueezySubscriptionCreated(
  webhook: Extract<LemonSqueezyWebhookResult, { kind: "subscription_created" }>,
): Promise<LemonSqueezySubscriptionUpdateResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = await lockSubscriptionUser(client, webhook.subscriptionId, webhook.userId);
    if (!user) {
      await client.query("ROLLBACK");
      return { status: "user-not-found", userId: null };
    }
    if (user === "mismatch") {
      await client.query("ROLLBACK");
      return { status: "subscription-mismatch", userId: webhook.userId };
    }
    if (isStaleEvent(user.lemon_squeezy_subscription_updated_at, webhook.updatedAt)) {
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

export async function applyLemonSqueezySubscriptionPayment(
  webhook: Extract<LemonSqueezyWebhookResult, { kind: "subscription_payment_success" }>,
  subscription: LemonSqueezySubscriptionSnapshot,
): Promise<LemonSqueezySubscriptionUpdateResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const eventKey = `subscription-invoice:${webhook.invoiceId}`;
    const existingEvent = await client.query(
      `SELECT user_id FROM lemon_squeezy_webhook_events WHERE order_id = $1`,
      [eventKey],
    );
    if (existingEvent.rows[0]) {
      await client.query("COMMIT");
      return {
        status: "already-processed",
        userId: Number(existingEvent.rows[0].user_id),
      };
    }
    const user = await lockSubscriptionUser(client, webhook.subscriptionId, webhook.userId);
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
    if (isStaleEvent(user.lemon_squeezy_subscription_updated_at, subscription.updatedAt)) {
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
      [user.id, subscription.renewsAt, webhook.subscriptionId, subscription.updatedAt],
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

export async function applyLemonSqueezySubscriptionExpired(
  webhook: Extract<LemonSqueezyWebhookResult, { kind: "subscription_expired" }>,
): Promise<LemonSqueezySubscriptionUpdateResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = await lockSubscriptionUser(client, webhook.subscriptionId, webhook.userId);
    if (!user) {
      await client.query("ROLLBACK");
      return { status: "user-not-found", userId: null };
    }
    if (user === "mismatch" || user.lemon_squeezy_subscription_id !== webhook.subscriptionId) {
      await client.query("ROLLBACK");
      return { status: "subscription-mismatch", userId: webhook.userId };
    }
    if (isStaleEvent(user.lemon_squeezy_subscription_updated_at, webhook.updatedAt, false)) {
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

export async function getProcessedLemonSqueezyInvoiceUserId(
  invoiceId: string,
): Promise<number | null> {
  const result = await pool.query(
    `SELECT user_id FROM lemon_squeezy_webhook_events WHERE order_id = $1`,
    [`subscription-invoice:${invoiceId}`],
  );
  const userId = Number(result.rows[0]?.user_id);
  return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}
