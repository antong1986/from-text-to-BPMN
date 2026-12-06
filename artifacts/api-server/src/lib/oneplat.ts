import { createHmac, timingSafeEqual } from "node:crypto";

export const ONEPLAT_PREMIUM_AMOUNT = 1_000;

type JsonObject = Record<string, unknown>;

export type OnePlatWebhook = {
  orderId: string;
  userId: number;
  amount: number;
  status: number;
  paymentId: string | null;
  shopId: string | null;
};

function asObject(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function readText(value: unknown, maxLength = 128): string | null {
  const text = typeof value === "string"
    ? value.trim()
    : typeof value === "number" && Number.isSafeInteger(value)
      ? String(value)
      : "";
  return text.length > 0 && text.length <= maxLength ? text : null;
}

function getWebhookPayload(root: JsonObject): JsonObject {
  return asObject(root.payload) ?? root;
}

function withoutSignatureFields(payload: JsonObject): JsonObject {
  const unsigned = { ...payload };
  delete unsigned.signature;
  delete unsigned.signature_v2;
  return unsigned;
}

function readInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^\d{1,16}$/.test(value)) {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : null;
  }
  return null;
}

export function buildOnePlatCheckoutPayload(input: {
  orderId: string;
  userId: number;
  email: string;
}): JsonObject {
  return {
    merchant_order_id: input.orderId,
    user_id: input.userId,
    amount: ONEPLAT_PREMIUM_AMOUNT,
    email: input.email,
    method: "sbp",
  };
}

export function isAllowedOnePlatPaymentUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === "pay.1plat.cash" &&
      /^\/pay\/[A-Za-z\d-]+\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

export function parseOnePlatCheckoutResponse(
  value: unknown,
): { url: string; providerReference: string | null } | null {
  const response = asObject(value);
  if (response?.success !== 1 && response?.success !== "1") return null;
  const url = response.url;
  if (!isAllowedOnePlatPaymentUrl(url)) return null;
  const payment = asObject(response.payment);
  const reference = readText(payment?.id ?? payment?.guid ?? response.guid);
  return { url, providerReference: reference };
}

export function createOnePlatWebhookSignature(
  payload: JsonObject,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(JSON.stringify(withoutSignatureFields(payload)))
    .digest("hex");
}

export function verifyOnePlatWebhookSignature(
  value: unknown,
  secret: string,
): boolean {
  const root = asObject(value);
  if (!root) return false;
  const payload = getWebhookPayload(root);
  const signature = readText(root.signature ?? payload.signature, 128);
  if (!signature || !/^[a-f\d]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(
    createOnePlatWebhookSignature(payload, secret),
    "hex",
  );
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length &&
    timingSafeEqual(expected, received);
}

export function parseOnePlatWebhook(value: unknown): OnePlatWebhook | null {
  const root = asObject(value);
  if (!root) return null;
  const payload = getWebhookPayload(root);
  const merchantOrderId = readText(payload.merchant_order_id, 64);
  const legacyOrderId = readText(payload.merchant_id, 64);
  if (merchantOrderId && legacyOrderId && merchantOrderId !== legacyOrderId) {
    return null;
  }
  const orderId = merchantOrderId ?? legacyOrderId;
  const rawUserId = readInteger(payload.user_id);
  const amount = readInteger(payload.amount);
  const status = readInteger(payload.status);
  const paymentId = readText(payload.payment_id);
  const shopId = readText(payload.shop_id);
  if (
    !orderId || !/^[\w-]{1,64}$/.test(orderId) ||
    !rawUserId || rawUserId <= 0 ||
    amount === null || amount <= 0 ||
    status === null
  ) {
    return null;
  }
  return { orderId, userId: rawUserId, amount, status, paymentId, shopId };
}

export function isOnePlatPaidStatus(status: number): boolean {
  return status === 1 || status === 2;
}
