import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import express from "express";
import { once } from "node:events";

const queries = [];
const database = {
  async query(sql, values = []) {
    const query = sql.replace(/\s+/g, " ").trim();
    queries.push({ query, values });
    if (query.includes("information_schema.columns")) {
      return { rows: [{ available: false }], rowCount: 1 };
    }
    if (query.startsWith("UPDATE users")) {
      return { rows: [{ free_generations_left: 0 }], rowCount: 1 };
    }
    throw new Error(`Unexpected query: ${query}`);
  },
};

const apiZodPath = new URL(
  "../../../lib/api-zod/src/generated/api.ts",
  import.meta.url,
).pathname;
const compiled = await build({
  entryPoints: [new URL("../src/routes/text-to-bpmn.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  packages: "external",
  plugins: [{
    name: "user-flow-test-dependencies",
    setup(builder) {
      builder.onResolve({ filter: /^@workspace\/db$/ }, () => ({
        path: "database",
        namespace: "user-flow-test",
      }));
      builder.onLoad({ filter: /.*/, namespace: "user-flow-test" }, () => ({
        contents: "export const pool = globalThis.__userFlowTestDatabase;",
      }));
      builder.onResolve({ filter: /^@workspace\/api-zod$/ }, () => ({
        path: apiZodPath,
      }));
    },
  }],
});
globalThis.__userFlowTestDatabase = database;
const routeModule = { exports: {} };
const workspaceRequire = createRequire(import.meta.url);
const apiZodRequire = createRequire(new URL(
  "../../../lib/api-zod/package.json",
  import.meta.url,
));
const testRequire = (id) => id === "zod" ? apiZodRequire(id) : workspaceRequire(id);
new Function("require", "module", "exports", compiled.outputFiles[0].text)(
  testRequire,
  routeModule,
  routeModule.exports,
);
delete globalThis.__userFlowTestDatabase;

const xml = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:collaboration id="C"><bpmn:participant id="P" name="Клиент" processRef="Process_1"/></bpmn:collaboration>
  <bpmn:process id="Process_1"><bpmn:laneSet id="L"><bpmn:lane id="Lane_1" name="Клиент">
    <bpmn:flowNodeRef>Task_1</bpmn:flowNodeRef>
  </bpmn:lane></bpmn:laneSet><bpmn:userTask id="Task_1" name="Подтвердить заявку"/></bpmn:process>
</bpmn:definitions>`;

function createApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = () => Boolean(user);
    if (user) req.user = user;
    req.log = {
      warn() {},
      error() {},
      info() {},
    };
    next();
  });
  app.use("/api", routeModule.exports.default);
  return app;
}

async function withServer(app, callback) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    await callback(`http://127.0.0.1:${address.port}/api/generate-user-flow`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("User Flow endpoint requires a signed-in account before parsing or calling AI", async () => {
  queries.length = 0;
  await withServer(createApp(null), async (url) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ xml, language: "en" }),
    });
    assert.equal(response.status, 401);
    assert.equal(queries.length, 0);
  });
});

test("User Flow endpoint blocks exhausted free accounts before provider usage", async () => {
  queries.length = 0;
  const user = {
    id: 42,
    isWhitelisted: false,
    isPremium: false,
    premiumUntil: null,
    freeGenerationsLeft: 0,
  };
  await withServer(createApp(user), async (url) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ xml, language: "en" }),
    });
    assert.equal(response.status, 402);
    assert.equal(queries.length, 0);
  });
});

test("User Flow endpoint rejects diagrams without user tasks without spending a credit", async () => {
  queries.length = 0;
  const user = {
    id: 42,
    isWhitelisted: false,
    isPremium: false,
    premiumUntil: null,
    freeGenerationsLeft: 1,
  };
  const automatedOnlyXml = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
    <bpmn:process id="Process_1"><bpmn:serviceTask id="Task_1" name="Send notification"/></bpmn:process>
  </bpmn:definitions>`;
  await withServer(createApp(user), async (url) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ xml: automatedOnlyXml, language: "en" }),
    });
    assert.equal(response.status, 400);
    assert.equal(queries.length, 0);
  });
});

test("User Flow endpoint reserves one shared free credit and returns validated UI details", async () => {
  queries.length = 0;
  const user = {
    id: 42,
    isWhitelisted: false,
    isPremium: false,
    premiumUntil: null,
    freeGenerationsLeft: 1,
  };
  const previousKey = process.env.AI_API_KEY;
  const previousBaseUrl = process.env.AI_BASE_URL;
  const previousFetch = globalThis.fetch;
  let providerRequest;
  process.env.AI_API_KEY = "synthetic-user-flow-key";
  process.env.AI_BASE_URL = "https://user-flow.test/v1";
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith("https://user-flow.test/")) {
      return previousFetch(input, init);
    }
    assert.equal(String(input), "https://user-flow.test/v1/chat/completions");
    providerRequest = JSON.parse(init.body);
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            mermaid: `flowchart TD
  subgraph role_customer["Клиент"]
    screen_confirm["Подтверждение заявки"]
  end`,
            screens: [{
              name: "Подтверждение заявки",
              role: "Клиент",
              elements: ["Номер заявки"],
              transitions: ["Подтвердить → Экран результата"],
            }],
          }),
        },
      }],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    await withServer(createApp(user), async (url) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ xml, language: "en" }),
      });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.screens[0].role, "Клиент");
      assert.match(result.mermaid, /^flowchart TD/);
      assert.equal(user.freeGenerationsLeft, 0);
      assert.equal(queries.filter(({ query }) => query.startsWith("UPDATE users")).length, 1);
      assert.match(providerRequest.messages[0].content, /ТОЛЬКО РУССКИЙ/);
    });
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = previousKey;
    if (previousBaseUrl === undefined) delete process.env.AI_BASE_URL;
    else process.env.AI_BASE_URL = previousBaseUrl;
  }
});
