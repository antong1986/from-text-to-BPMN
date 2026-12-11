import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { registerPingRoutes } from "../src/lib/ping.ts";

test("GET and HEAD /ping and /health return the public status JSON", async () => {
  const app = express();
  registerPingRoutes(app);
  const server = app.listen(0);
  await once(server, "listening");

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    for (const path of ["/ping", "/health"]) {
      const url = `http://127.0.0.1:${address.port}${path}`;
      const getResponse = await fetch(url);
      assert.equal(getResponse.status, 200);
      assert.match(getResponse.headers.get("content-type") ?? "", /^application\/json/);
      assert.deepEqual(await getResponse.json(), { status: "ok" });

      const headResponse = await fetch(url, { method: "HEAD" });
      assert.equal(headResponse.status, 200);
      assert.match(headResponse.headers.get("content-type") ?? "", /^application\/json/);
      assert.equal(await headResponse.text(), "");
    }
  } finally {
    server.close();
    await once(server, "close");
  }
});
