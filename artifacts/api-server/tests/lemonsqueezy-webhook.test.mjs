import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import express from "express";
import { build } from "esbuild";

const signingSecret = "synthetic-webhook-test-secret";
const variantId = "4200";
const logs = [];
const users = new Map();
const events = new Map();
let subscriptionSnapshot;
let apiCalls = 0;
let releasedClients = 0;

const database = {
  async query(sql, values = []) {
    const query = sql.replace(/\s+/g, " ").trim();
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(query)) {
      return { rows: [], rowCount: 0 };
    }
    if (query.startsWith("SELECT user_id FROM lemon_squeezy_webhook_events")) {
      const id = events.get(values[0]);
      return { rows: id ? [{ user_id: id }] : [], rowCount: id ? 1 : 0 };
    }
    if (query.includes("FROM users") && query.includes("FOR UPDATE")) {
      const rows = [...users.values()].filter(user =>
        query.includes("lemon_squeezy_subscription_id = $1")
          ? user.lemon_squeezy_subscription_id === values[0] || user.id === values[1]
          : user.id === values[0],
      );
      return { rows: rows.map(user => ({ ...user })), rowCount: rows.length };
    }
    if (query.startsWith("INSERT INTO lemon_squeezy_webhook_events")) {
      if (events.has(values[0])) return { rows: [], rowCount: 0 };
      events.set(values[0], values[1]);
      return { rows: [{ order_id: values[0] }], rowCount: 1 };
    }
    if (query.startsWith("UPDATE users")) {
      const user = users.get(values[0]);
      if (!user) return { rows: [], rowCount: 0 };
      if (query.includes("SET is_premium = false")) {
        assert.equal(user.lemon_squeezy_subscription_id, values[3]);
        user.is_premium = false;
        user.premium_until = values[1] ?? user.premium_until;
        user.lemon_squeezy_subscription_updated_at = values[2];
      } else if (query.includes("lemon_squeezy_subscription_id = $3")) {
        user.is_premium = true;
        user.premium_until = values[1];
        user.lemon_squeezy_subscription_id = values[2];
        user.lemon_squeezy_subscription_updated_at = values[3];
      } else if (query.includes("WHEN lemon_squeezy_subscription_id IS NULL")) {
        if (!user.lemon_squeezy_subscription_id) {
          user.is_premium = true;
          user.premium_until = "legacy-order-period";
        }
      } else {
        throw new Error(`Unexpected UPDATE: ${query}`);
      }
      return { rows: [{ id: user.id }], rowCount: 1 };
    }
    throw new Error(`Unexpected test query: ${query}`);
  },
  async connect() {
    return { query: database.query, release() { releasedClients++; } };
  },
};

// Bundle the real router with a synthetic DB and provider response. No live keys,
// real accounts, payment requests, or database writes are used by these tests.
const compiled = await build({
  entryPoints: [new URL("../src/routes/payment.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  packages: "external",
  define: {
    "process.env.LEMONSQUEEZY_WEBHOOK_SECRET": JSON.stringify(signingSecret),
    "process.env.LEMON_SQUEEZY_WEBHOOK_SECRET": "undefined",
    "process.env.LEMON_SQUEEZY_VARIANT_ID": JSON.stringify(variantId),
    "process.env.LEMON_SQUEEZY_API_KEY": JSON.stringify("synthetic-api-key"),
  },
  plugins: [{
    name: "synthetic-database",
    setup(builder) {
      builder.onResolve({ filter: /^@workspace\/db$/ }, () => ({
        path: "db",
        namespace: "test-db",
      }));
      builder.onLoad({ filter: /.*/, namespace: "test-db" }, () => ({
        contents: "export const pool = globalThis.__lemonWebhookTestDatabase;",
      }));
    },
  }],
});
globalThis.__lemonWebhookTestDatabase = database;
const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(
  createRequire(import.meta.url), module, module.exports,
);
delete globalThis.__lemonWebhookTestDatabase;

const app = express();
app.use(express.raw({ type: "application/json" }));
app.use((req, _res, next) => {
  req.log = Object.fromEntries(["info", "warn", "error"].map(level => [
    level, (...args) => logs.push({ level, args }),
  ]));
  next();
});
app.use("/api", module.exports.default);

const baseSubscription = {
  type: "subscriptions",
  id: "501",
  attributes: {
    variant_id: Number(variantId),
    status: "active",
    renews_at: "2027-01-06T12:00:00Z",
    updated_at: "2026-12-06T12:00:00Z",
  },
};

test("real webhook router handles the signed recurring subscription lifecycle", async () => {
  users.set(37, {
    id: 37,
    is_premium: false,
    premium_until: null,
    lemon_squeezy_subscription_id: null,
    lemon_squeezy_subscription_updated_at: null,
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/payment/webhook-lemonsqueezy`;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith("https://api.lemonsqueezy.com/v1/")) {
      apiCalls++;
      assert.equal(String(input), `https://api.lemonsqueezy.com/v1/subscriptions/${subscriptionSnapshot.id}`);
      return new Response(JSON.stringify({ data: subscriptionSnapshot }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };
  async function post(eventName, data, customData, invalidSignature = false) {
    const body = JSON.stringify({
      meta: { event_name: eventName, ...(customData ? { custom_data: customData } : {}) },
      data,
    });
    const signature = createHmac("sha256", signingSecret).update(body).digest("hex");
    const response = await originalFetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Signature": invalidSignature ? "0".repeat(64) : signature,
      },
      body,
    });
    await response.text();
    return response.status;
  }
  try {
    assert.equal(await post("subscription_created", baseSubscription, { user_id: "37" }, true), 401);
    assert.equal(users.get(37).is_premium, false);

    assert.equal(await post("subscription_created", baseSubscription, { user_id: "37" }), 200);
    const user = users.get(37);
    assert.equal(user.is_premium, true);
    assert.equal(user.lemon_squeezy_subscription_id, "501");
    assert.equal(user.premium_until, "2027-01-06T12:00:00.000Z");

    // The accompanying order must not overwrite the subscription billing period.
    assert.equal(await post("order_created", {
      type: "orders", id: "1001",
      attributes: { status: "paid", first_order_item: { variant_id: Number(variantId) } },
    }, { userId: "37" }), 200);
    assert.equal(user.premium_until, "2027-01-06T12:00:00.000Z");

    subscriptionSnapshot = {
      ...baseSubscription,
      attributes: {
        ...baseSubscription.attributes,
        renews_at: "2027-02-06T12:00:00Z",
        updated_at: "2027-01-06T12:00:00Z",
      },
    };
    const invoice = {
      type: "subscription-invoices", id: "9001",
      attributes: { subscription_id: 501, status: "paid" },
    };
    assert.equal(await post("subscription_payment_success", invoice), 200);
    assert.equal(user.premium_until, "2027-02-06T12:00:00.000Z");
    assert.equal(apiCalls, 1);
    assert.equal(await post("subscription_payment_success", invoice), 200);
    assert.equal(apiCalls, 1, "duplicate invoices do not require another provider call");

    assert.equal(await post("subscription_created", baseSubscription, { user_id: "37" }), 200);
    assert.equal(user.premium_until, "2027-02-06T12:00:00.000Z", "late creation must not roll back renewal");

    assert.equal(await post("subscription_cancelled", {
      ...baseSubscription,
      attributes: { ...baseSubscription.attributes, status: "cancelled" },
    }), 200);
    assert.equal(user.is_premium, true, "cancelled must preserve paid access");

    const expired = {
      ...baseSubscription,
      attributes: {
        ...baseSubscription.attributes,
        status: "expired",
        ends_at: "2027-02-06T12:00:00Z",
        updated_at: "2027-02-06T12:00:01Z",
      },
    };
    assert.equal(await post("subscription_expired", expired), 200);
    assert.equal(user.is_premium, false);
    assert.equal(await post("subscription_expired", expired), 200);
    assert.equal(user.is_premium, false);
    assert.equal(await post("subscription_payment_success", invoice), 200);
    assert.equal(user.is_premium, false, "a duplicate paid invoice must not reactivate an expired subscription");

    // If subscription_created was delayed, signed custom user data can bind
    // the first successful invoice to an existing account.
    users.set(38, {
      id: 38,
      is_premium: false,
      premium_until: null,
      lemon_squeezy_subscription_id: null,
      lemon_squeezy_subscription_updated_at: null,
    });
    subscriptionSnapshot = { ...subscriptionSnapshot, id: "502" };
    assert.equal(await post("subscription_payment_success", {
      type: "subscription-invoices", id: "9002",
      attributes: { subscription_id: 502, status: "paid" },
    }, { user_id: "38" }), 200);
    assert.equal(users.get(38).lemon_squeezy_subscription_id, "502");
    assert.equal(users.get(38).is_premium, true);

    // An expiration for an old subscription must not revoke a new one.
    const replacementSubscription = {
      ...baseSubscription,
      id: "503",
      attributes: {
        ...baseSubscription.attributes,
        renews_at: "2027-03-07T12:00:00Z",
        updated_at: "2027-02-07T12:00:00Z",
      },
    };
    assert.equal(await post("subscription_created", replacementSubscription, { user_id: "37" }), 200);
    assert.equal(user.lemon_squeezy_subscription_id, "503");
    assert.equal(await post("subscription_expired", expired, { user_id: "37" }), 200);
    assert.equal(user.is_premium, true);
    assert.equal(user.lemon_squeezy_subscription_id, "503");

    const processed = logs.find(entry =>
      entry.args[0]?.event_name === "subscription_payment_success" &&
      entry.args[0]?.user_id === 37 &&
      entry.args[0]?.result === "updated",
    );
    assert.ok(processed, "logs contain the event, resolved user, status and result");
    assert.equal(processed.args[0].status, "paid");
    assert.ok(releasedClients >= 5);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
