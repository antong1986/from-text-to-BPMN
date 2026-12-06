import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  buildLemonSqueezyCheckoutPayload,
  isAllowedLemonSqueezyCheckoutUrl,
  parseLemonSqueezySubscription,
  parseLemonSqueezyWebhook,
  verifyLemonSqueezySignature,
} from "../src/lib/lemonsqueezy.ts";

const webhookSecret = "test-lemon-webhook-secret";
const variantId = "4200";

function signedBody(payload) {
  const body = Buffer.from(JSON.stringify(payload));
  const signature = createHmac("sha256", webhookSecret).update(body).digest("hex");
  return { body, signature };
}

const orderCreated = {
  meta: {
    event_name: "order_created",
    custom_data: { userId: "37" },
  },
  data: {
    type: "orders",
    id: "order-abc-12",
    attributes: {
        status: "paid",
      first_order_item: { variant_id: Number(variantId) },
    },
  },
};

test("builds a JSON:API checkout with the configured variant and user metadata", () => {
  const payload = buildLemonSqueezyCheckoutPayload({
    storeId: "23",
    variantId,
    userId: 37,
    email: "buyer@example.com",
  });

  assert.equal(payload.data.type, "checkouts");
  assert.equal(payload.data.attributes.store_id, 23);
  assert.equal(payload.data.attributes.variant_id, 4200);
  assert.deepEqual(payload.data.attributes.product_options.enabled_variants, [4200]);
  assert.equal(payload.data.attributes.checkout_data.email, "buyer@example.com");
  assert.deepEqual(payload.data.attributes.checkout_data.custom, { user_id: "37" });
  assert.equal(payload.data.relationships.store.data.id, "23");
  assert.equal(payload.data.relationships.variant.data.id, "4200");
});

test("accepts only HTTPS Lemon Squeezy checkout URLs", () => {
  assert.equal(isAllowedLemonSqueezyCheckoutUrl("https://demo.lemonsqueezy.com/checkout/buy/abc"), true);
  assert.equal(isAllowedLemonSqueezyCheckoutUrl("http://demo.lemonsqueezy.com/checkout"), false);
  assert.equal(isAllowedLemonSqueezyCheckoutUrl("https://example.com/checkout"), false);
});

test("verifies HMAC-SHA256 against the exact raw webhook body", () => {
  const { body, signature } = signedBody(orderCreated);
  assert.equal(verifyLemonSqueezySignature(body, signature, webhookSecret), true);
  assert.equal(verifyLemonSqueezySignature(body, signature, "wrong-secret"), false);
  assert.equal(verifyLemonSqueezySignature(Buffer.from(`${body.toString()} `), signature, webhookSecret), false);
  assert.equal(verifyLemonSqueezySignature(body, "not-a-signature", webhookSecret), false);
});

test("extracts the user and order from a matching order_created event", () => {
  const { body } = signedBody(orderCreated);
  assert.deepEqual(parseLemonSqueezyWebhook(body, variantId), {
    kind: "order_created",
    eventName: "order_created",
    orderId: "order-abc-12",
    status: "paid",
    userId: 37,
  });
});

test("does not grant Premium for other events or different variants", () => {
  const otherEvent = signedBody({
    ...orderCreated,
    meta: { ...orderCreated.meta, event_name: "order_refunded" },
  }).body;
  assert.deepEqual(parseLemonSqueezyWebhook(otherEvent, variantId), {
    kind: "ignored",
    eventName: "order_refunded",
    reason: "Unsupported event: order_refunded",
    status: "paid",
    userId: 37,
  });

  const otherVariant = signedBody({
    ...orderCreated,
    data: {
      ...orderCreated.data,
      attributes: {
        ...orderCreated.data.attributes,
        first_order_item: { variant_id: 99 },
      },
    },
  }).body;
  assert.equal(parseLemonSqueezyWebhook(otherVariant, variantId).kind, "ignored");

  const unpaidOrder = signedBody({
    ...orderCreated,
    data: {
      ...orderCreated.data,
      attributes: {
        ...orderCreated.data.attributes,
        status: "pending",
      },
    },
  }).body;
  assert.equal(parseLemonSqueezyWebhook(unpaidOrder, variantId).kind, "invalid");
});

test("rejects malformed JSON and invalid custom user IDs", () => {
  assert.equal(parseLemonSqueezyWebhook(Buffer.from("{"), variantId).kind, "invalid");
  const invalidUser = signedBody({
    ...orderCreated,
    meta: { ...orderCreated.meta, custom_data: { userId: "not-a-user" } },
  }).body;
  assert.equal(parseLemonSqueezyWebhook(invalidUser, variantId).kind, "invalid");
});

test("parses subscription_created with user_id, status, and renews_at", () => {
  const payload = {
    meta: {
      event_name: "subscription_created",
      custom_data: { user_id: 37 },
    },
    data: {
      type: "subscriptions",
      id: "501",
      attributes: {
        variant_id: Number(variantId),
        status: "active",
        renews_at: "2026-12-30T12:00:00.000000Z",
        updated_at: "2026-11-30T12:00:00.000000Z",
      },
    },
  };
  const { body } = signedBody(payload);
  assert.deepEqual(parseLemonSqueezyWebhook(body, variantId), {
    kind: "subscription_created",
    eventName: "subscription_created",
    renewsAt: "2026-12-30T12:00:00.000Z",
    status: "active",
    subscriptionId: "501",
    updatedAt: "2026-11-30T12:00:00.000Z",
    userId: 37,
    variantId,
  });
});

test("parses a successful invoice by subscription id when custom user data is absent", () => {
  const { body } = signedBody({
    meta: { event_name: "subscription_payment_success" },
    data: {
      type: "subscription-invoices",
      id: "9001",
      attributes: {
        subscription_id: 501,
        status: "paid",
      },
    },
  });
  assert.deepEqual(parseLemonSqueezyWebhook(body, variantId), {
    kind: "subscription_payment_success",
    eventName: "subscription_payment_success",
    invoiceId: "9001",
    status: "paid",
    subscriptionId: "501",
    userId: null,
  });
});

test("parses subscription_expired without treating cancellation as expiration", () => {
  const expired = signedBody({
    meta: { event_name: "subscription_expired" },
    data: {
      type: "subscriptions",
      id: "501",
      attributes: {
        variant_id: Number(variantId),
        status: "expired",
        ends_at: "2026-12-30T12:00:00Z",
        updated_at: "2026-12-30T12:00:01Z",
      },
    },
  }).body;
  assert.deepEqual(parseLemonSqueezyWebhook(expired, variantId), {
    kind: "subscription_expired",
    endsAt: "2026-12-30T12:00:00.000Z",
    eventName: "subscription_expired",
    status: "expired",
    subscriptionId: "501",
    updatedAt: "2026-12-30T12:00:01.000Z",
    userId: null,
    variantId,
  });

  const cancelled = signedBody({
    meta: { event_name: "subscription_cancelled" },
    data: { type: "subscriptions", id: "501", attributes: { status: "cancelled" } },
  }).body;
  assert.equal(parseLemonSqueezyWebhook(cancelled, variantId).kind, "ignored");
});

test("validates the authoritative subscription snapshot before extending Premium", () => {
  const response = {
    data: {
      type: "subscriptions",
      id: "501",
      attributes: {
        variant_id: Number(variantId),
        status: "active",
        renews_at: "2027-01-30T12:00:00Z",
        updated_at: "2026-12-30T12:00:00Z",
      },
    },
  };
  assert.deepEqual(parseLemonSqueezySubscription(response, "501", variantId), {
    renewsAt: "2027-01-30T12:00:00.000Z",
    status: "active",
    updatedAt: "2026-12-30T12:00:00.000Z",
    variantId,
  });
  assert.equal(parseLemonSqueezySubscription(response, "other", variantId), null);
  assert.equal(parseLemonSqueezySubscription(response, "501", "99"), null);
});
