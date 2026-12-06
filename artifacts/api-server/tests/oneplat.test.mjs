import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  buildOnePlatCheckoutPayload,
  createOnePlatWebhookSignature,
  isAllowedOnePlatPaymentUrl,
  isOnePlatPaidStatus,
  parseOnePlatCheckoutResponse,
  parseOnePlatWebhook,
  verifyOnePlatWebhookSignature,
} from '../src/lib/oneplat.ts';

const secret = 'test-oneplat-shop-secret';
const eventPayload = {
  payment_id: 873,
  merchant_id: 'order-1042',
  user_id: 51,
  status: 1,
  amount: 1000,
  amount_to_pay: 1000,
};

test('creates an SBP checkout payload with the configured price and account ID', () => {
  assert.deepEqual(buildOnePlatCheckoutPayload({
    orderId: 'order-1042',
    userId: 51,
    email: 'user@example.com',
  }), {
    merchant_order_id: 'order-1042',
    user_id: 51,
    amount: 1000,
    email: 'user@example.com',
    method: 'sbp',
  });
});

test('accepts only the documented HTTPS 1plat checkout URL', () => {
  assert.equal(isAllowedOnePlatPaymentUrl('https://pay.1plat.cash/pay/abc-123'), true);
  assert.equal(isAllowedOnePlatPaymentUrl('http://pay.1plat.cash/pay/abc'), false);
  assert.equal(isAllowedOnePlatPaymentUrl('https://1plat.cash/pay/abc'), false);
  assert.equal(isAllowedOnePlatPaymentUrl('https://pay.1plat.cash.attacker.test/pay/abc'), false);
  assert.equal(isAllowedOnePlatPaymentUrl('https://pay.1plat.cash/redirect?to=https://attacker.test'), false);
});

test('parses a successful 1plat order and rejects invalid or external checkout URLs', () => {
  assert.deepEqual(parseOnePlatCheckoutResponse({
    success: 1,
    guid: 'abc-123',
    payment: { id: 873 },
    url: 'https://pay.1plat.cash/pay/abc-123',
  }), {
    url: 'https://pay.1plat.cash/pay/abc-123',
    providerReference: '873',
  });
  assert.equal(parseOnePlatCheckoutResponse({
    success: 0,
    url: 'https://pay.1plat.cash/pay/abc-123',
  }), null);
  assert.equal(parseOnePlatCheckoutResponse({
    success: 1,
    url: 'https://attacker.test/pay/abc-123',
  }), null);
});

test('verifies the documented HMAC-SHA256 callback signature in both body shapes', () => {
  const signature = createOnePlatWebhookSignature(eventPayload, secret);
  assert.equal(
    signature,
    createHmac('sha256', secret).update(JSON.stringify(eventPayload)).digest('hex'),
  );
  assert.equal(
    verifyOnePlatWebhookSignature({ ...eventPayload, signature }, secret),
    true,
  );
  assert.equal(
    verifyOnePlatWebhookSignature({
      payload: eventPayload,
      signature,
    }, secret),
    true,
  );
  assert.equal(
    verifyOnePlatWebhookSignature({
      ...eventPayload,
      amount: 999,
      signature,
    }, secret),
    false,
  );
  assert.equal(
    verifyOnePlatWebhookSignature({
      ...eventPayload,
      signature,
    }, 'wrong-secret'),
    false,
  );
  assert.equal(verifyOnePlatWebhookSignature(eventPayload, secret), false);
});

test('parses an authenticated callback and recognizes paid statuses only', () => {
  assert.deepEqual(parseOnePlatWebhook({
    ...eventPayload,
    signature: createOnePlatWebhookSignature(eventPayload, secret),
  }), {
    orderId: 'order-1042',
    userId: 51,
    amount: 1000,
    status: 1,
    paymentId: '873',
    shopId: null,
  });
  assert.deepEqual(parseOnePlatWebhook({
    payload: {
      merchant_order_id: 'order-1042',
      user_id: 51,
      amount: 1000,
      status: 2,
      payment_id: 873,
    },
  }), {
    orderId: 'order-1042',
    userId: 51,
    amount: 1000,
    status: 2,
    paymentId: '873',
    shopId: null,
  });
  assert.equal(isOnePlatPaidStatus(1), true);
  assert.equal(isOnePlatPaidStatus(2), true);
  assert.equal(isOnePlatPaidStatus(0), false);
  assert.equal(parseOnePlatWebhook({
    ...eventPayload,
    merchant_order_id: 'another-order',
  }), null);
});
