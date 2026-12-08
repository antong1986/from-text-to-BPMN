import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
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

function createApp(user, logEntries = []) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = () => Boolean(user);
    if (user) req.user = user;
    req.log = {
      warn() {},
      debug() {},
      error(fields, message) {
        logEntries.push({ fields, message });
      },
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

test("document upload returns Markdown and TXT immediately without auth, model calls, or quota use", async () => {
  queries.length = 0;
  const previousFetch = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/chat/completions")) providerCalls++;
    return previousFetch(input, init);
  };
  const samples = [
    {
      mimeType: "text/markdown",
      filename: "process.md",
      contents: "# Оплата\r\n\r\n1. Проверить данные",
      expected: "# Оплата\n\n1. Проверить данные",
    },
    {
      mimeType: "text/plain",
      filename: "process.txt",
      contents: "Заявка создана\rПроверить заявку",
      expected: "Заявка создана\nПроверить заявку",
    },
  ];

  try {
    for (const sample of samples) {
      await withServer(createApp(null), async (url) => {
        const form = new FormData();
        form.append("file", new Blob([sample.contents], { type: sample.mimeType }), sample.filename);
        const response = await fetch(url.replace("/generate-user-flow", "/upload-document"), {
          method: "POST",
          body: form,
        });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { description: sample.expected });
      });
    }
    const docx = await readFile(new URL("./fixtures/minimal-process.docx", import.meta.url));
    await withServer(createApp(null), async (url) => {
      const form = new FormData();
      form.append(
        "file",
        new Blob([docx], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
        "process.docx",
      );
      const response = await fetch(url.replace("/generate-user-flow", "/upload-document"), {
        method: "POST",
        body: form,
      });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.match(payload.description, /Клиент оформляет заказ\./);
      assert.equal("graph" in payload, false);
    });
  } finally {
    globalThis.fetch = previousFetch;
  }
  assert.equal(providerCalls, 0);
  assert.equal(queries.length, 0);
});

async function generateWithGeminiFailure(primaryFailure) {
  queries.length = 0;
  process.env.AI_API_KEY = "synthetic-gemini-key";
  process.env.AI_BASE_URL = "https://gemini.test/v1beta/openai";
  process.env.AI_MODEL_NAME = "gemini-3.6-flash";
  process.env.OPENROUTER_API_KEY = "synthetic-openrouter-key";

  const previousFetch = globalThis.fetch;
  const counts = { primary: 0, fallback: 0 };
  const graph = {
    nodes: [
      { id: "start", type: "start", name: "Начало" },
      { id: "task", type: "userTask", name: "Оформить заказ" },
      { id: "end", type: "end", name: "Завершение" },
    ],
    edges: [
      { from: "start", to: "task" },
      { from: "task", to: "end" },
    ],
  };
  let fallbackRequest;

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://gemini.test/")) {
      counts.primary++;
      if (primaryFailure === "timeout") {
        throw Object.assign(new Error("The operation was aborted due to timeout"), {
          name: "TimeoutError",
        });
      }
      return new Response(JSON.stringify({ error: { message: "temporary provider failure" } }), {
        status: primaryFailure,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url === "https://openrouter.ai/api/v1/chat/completions") {
      counts.fallback++;
      fallbackRequest = JSON.parse(init.body);
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ graph }) } }],
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return previousFetch(input, init);
  };

  try {
    const user = {
      id: 42,
      isWhitelisted: false,
      isPremium: false,
      premiumUntil: null,
      freeGenerationsLeft: 1,
    };
    let result;
    await withServer(createApp(user), async (url) => {
      const response = await fetch(url.replace("/generate-user-flow", "/generate"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: "Клиент оформляет заказ и подтверждает оплату." }),
      });
      result = { status: response.status, payload: await response.json() };
    });
    return { ...result, counts, fallbackRequest, user };
  } finally {
    globalThis.fetch = previousFetch;
    delete process.env.AI_API_KEY;
    delete process.env.AI_BASE_URL;
    delete process.env.AI_MODEL_NAME;
    delete process.env.OPENROUTER_API_KEY;
  }
}

for (const providerStatus of [503, 502, 429]) {
  test(`diagram generation falls back to OpenRouter after Gemini HTTP ${providerStatus}`, async () => {
    const result = await generateWithGeminiFailure(providerStatus);
    assert.equal(result.status, 200);
    assert.deepEqual(result.payload.graph.nodes.map(({ id }) => id), ["start", "task", "end"]);
    assert.equal(result.counts.primary, 3);
    assert.equal(result.counts.fallback, 1);
    assert.equal(result.fallbackRequest.model, "google/gemini-3.8-flash");
    assert.equal(result.user.freeGenerationsLeft, 0);
  });
}

test("diagram generation falls back to OpenRouter after Gemini times out", async () => {
  const result = await generateWithGeminiFailure("timeout");
  assert.equal(result.status, 200);
  assert.equal(result.counts.primary, 3);
  assert.equal(result.counts.fallback, 1);
  assert.equal(result.fallbackRequest.model, "google/gemini-3.8-flash");
});

test("User Flow endpoint reserves one shared free credit and returns only the Mermaid flow", async () => {
  queries.length = 0;
  const user = {
    id: 42,
    isWhitelisted: false,
    isPremium: false,
    premiumUntil: null,
    freeGenerationsLeft: 1,
  };
  const previousKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  const previousTimeout = AbortSignal.timeout;
  const timeoutValues = [];
  let providerRequest;
  process.env.OPENROUTER_API_KEY = "synthetic-user-flow-key";
  AbortSignal.timeout = (ms) => {
    timeoutValues.push(ms);
    return new AbortController().signal;
  };
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith("https://openrouter.ai/")) {
      return previousFetch(input, init);
    }
    assert.equal(String(input), "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer synthetic-user-flow-key");
    providerRequest = JSON.parse(init.body);
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: `\`\`\`mermaid
graph TD
subgraph Клиент
  action_confirm["Подтвердить "заявку""] --> |Продолжить| action_review["Проверить заявку"]
end
\`\`\``,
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
      assert.deepEqual(Object.keys(result), ["mermaid"]);
      assert.equal(
        result.mermaid,
        `flowchart TD
subgraph role_1["Клиент"]
  action_confirm["Подтвердить 'заявку'"] -->|Продолжить| action_review["Проверить заявку"]
end`,
      );
      assert.equal(user.freeGenerationsLeft, 0);
      assert.equal(queries.filter(({ query }) => query.startsWith("UPDATE users")).length, 1);
      assert.equal(providerRequest.model, "openai/gpt-4o-mini");
      assert.equal(providerRequest.max_tokens, 4000);
      assert.ok(timeoutValues.includes(120_000));
      assert.match(providerRequest.messages[0].content, /Return ONLY clean Mermaid diagram code/);
      assert.match(providerRequest.messages[0].content, /exact role indicated by its BPMN lane assignment/);
      assert.match(providerRequest.messages[0].content, /3–6 words/);
      assert.match(providerRequest.messages[0].content, /outgoing transitions immediately after it/);
      assert.doesNotMatch(providerRequest.messages[0].content, /Return only valid JSON/);
      assert.match(providerRequest.messages[0].content, /ТОЛЬКО РУССКИЙ/);
      assert.match(providerRequest.messages[0].content, /Every outgoing edge from a diamond MUST have a short, visible branch label/);
      const compactContext = JSON.parse(providerRequest.messages[1].content);
      assert.equal(Object.hasOwn(compactContext, "xml"), false);
      assert.deepEqual(compactContext.p[0].r, ["Клиент"]);
      assert.deepEqual(compactContext.p[0].n[0], ["n1", "U", "Подтвердить заявку", 0]);
      assert.equal(JSON.stringify(providerRequest).includes("BPMNDiagram"), false);
    });
  } finally {
    globalThis.fetch = previousFetch;
    AbortSignal.timeout = previousTimeout;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
});

test("User Flow endpoint returns a clear error when the model omits all transition arrows", async () => {
  queries.length = 0;
  const user = {
    id: 42,
    isWhitelisted: false,
    isPremium: false,
    premiumUntil: null,
    freeGenerationsLeft: 1,
  };
  const previousKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  const previousTimeout = AbortSignal.timeout;
  const logEntries = [];
  process.env.OPENROUTER_API_KEY = "synthetic-user-flow-key";
  AbortSignal.timeout = () => new AbortController().signal;
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith("https://openrouter.ai/")) {
      return new Response(JSON.stringify({
        choices: [{ message: { content: `flowchart TD\n  action_review["Review request"]` } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return previousFetch(input, init);
  };

  try {
    await withServer(createApp(user, logEntries), async (url) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ xml, language: "en" }),
      });
      assert.equal(response.status, 502);
      assert.match((await response.json()).error, /without transition arrows \(-->\).*may be truncated/);
      assert.ok(logEntries.some(({ fields }) => fields?.event === "user_flow_generation_failed"));
    });
  } finally {
    globalThis.fetch = previousFetch;
    AbortSignal.timeout = previousTimeout;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
});

test("User Flow endpoint returns OpenRouter HTTP status details and logs the cause", async () => {
  queries.length = 0;
  const user = {
    id: 42,
    isWhitelisted: false,
    isPremium: false,
    premiumUntil: null,
    freeGenerationsLeft: 1,
  };
  const previousKey = process.env.OPENROUTER_API_KEY;
  const previousFetch = globalThis.fetch;
  const previousTimeout = AbortSignal.timeout;
  const logEntries = [];
  process.env.OPENROUTER_API_KEY = "synthetic-user-flow-key";
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith("https://openrouter.ai/")) {
      return new Response(JSON.stringify({
        error: { message: "Provider quota exhausted", code: 429 },
      }), { status: 429, headers: { "Content-Type": "application/json" } });
    }
    return previousFetch(input, init);
  };

  try {
    await withServer(createApp(user, logEntries), async (url) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ xml, language: "en" }),
      });
      assert.equal(response.status, 503);
      assert.match((await response.json()).error, /OpenRouter returned HTTP 429: Provider quota exhausted/);
      assert.ok(logEntries.some(({ fields }) => fields?.event === "user_flow_generation_failed"));
    });
  } finally {
    globalThis.fetch = previousFetch;
    AbortSignal.timeout = previousTimeout;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
});

test("CJM endpoint returns a localized no-human explanation without calling the model or spending a credit", async () => {
  queries.length = 0;
  const user = {
    id: 42,
    isWhitelisted: false,
    isPremium: false,
    premiumUntil: null,
    freeGenerationsLeft: 1,
  };
  const automatedOnlyXml = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
    <bpmn:process id="Process_1" name="Автоматический процесс">
      <bpmn:serviceTask id="Task_1" name="Отправить уведомление"/>
    </bpmn:process>
  </bpmn:definitions>`;
  const previousFetch = globalThis.fetch;
  let providerCalls = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/chat/completions")) providerCalls++;
    return previousFetch(input, init);
  };

  try {
    await withServer(createApp(user), async (url) => {
      const response = await fetch(url.replace("/generate-user-flow", "/generate-cjm"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ xml: automatedOnlyXml, language: "ru" }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        hasHumanPersona: false,
        message: "В процессе нет задач с участием человека, поэтому карту пути пользователя построить нельзя.",
        persona: null,
        stages: [],
      });
    });
  } finally {
    globalThis.fetch = previousFetch;
  }
  assert.equal(providerCalls, 0);
  assert.equal(queries.filter(({ query }) => query.startsWith("UPDATE users")).length, 0);
});

test("CJM endpoint retries Gemini 503 and falls back within the 90-second budget", async () => {
  queries.length = 0;
  const user = {
    id: 42,
    isWhitelisted: false,
    isPremium: false,
    premiumUntil: null,
    freeGenerationsLeft: 1,
  };
  const previousEnv = {
    AI_API_KEY: process.env.AI_API_KEY,
    AI_BASE_URL: process.env.AI_BASE_URL,
    AI_MODEL_NAME: process.env.AI_MODEL_NAME,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  };
  const previousFetch = globalThis.fetch;
  const previousTimeout = AbortSignal.timeout;
  const timeoutValues = [];
  const counts = { primary: 0, fallback: 0 };
  let fallbackRequest;
  process.env.AI_API_KEY = "synthetic-gemini-key";
  process.env.AI_BASE_URL = "https://gemini.test/v1beta/openai";
  process.env.AI_MODEL_NAME = "gemini-3.6-flash";
  process.env.OPENROUTER_API_KEY = "synthetic-openrouter-key";
  AbortSignal.timeout = (ms) => {
    timeoutValues.push(ms);
    return new AbortController().signal;
  };

  const stages = Array.from({ length: 4 }, (_, index) => ({
    stage: `Этап ${index + 1}`,
    actions: ["Подать заявку"],
    touchpoints: ["Форма"],
    emotions: { description: "Спокойствие", score: 1, emoji: "🙂" },
    painPoints: ["Неясное поле"],
    opportunities: ["Добавить подсказку"],
  }));
  const modelResponse = {
    hasHumanPersona: true,
    message: "Карта готова",
    persona: { name: "Клиент", summary: "Подаёт заявку", goal: "Получить решение" },
    stages,
  };
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://gemini.test/")) {
      counts.primary++;
      return new Response(JSON.stringify({ error: { message: "temporary provider failure" } }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url === "https://openrouter.ai/api/v1/chat/completions") {
      counts.fallback++;
      fallbackRequest = JSON.parse(init.body);
      return new Response(JSON.stringify({
        choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(modelResponse)}\n\`\`\`` } }],
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return previousFetch(input, init);
  };

  try {
    await withServer(createApp(user), async (url) => {
      const response = await fetch(url.replace("/generate-user-flow", "/generate-cjm"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ xml, language: "en" }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), modelResponse);
    });
  } finally {
    globalThis.fetch = previousFetch;
    AbortSignal.timeout = previousTimeout;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  assert.equal(counts.primary, 3);
  assert.equal(counts.fallback, 1);
  assert.equal(fallbackRequest.model, "google/gemini-3.8-flash");
  assert.equal(fallbackRequest.max_tokens, 6_000);
  assert.ok(timeoutValues.includes(30_000));
  assert.ok(timeoutValues.includes(15_000));
  assert.match(fallbackRequest.messages[0].content, /exactly 4 to 7 sequential stages/);
  const compactContext = fallbackRequest.messages[1].content;
  assert.doesNotMatch(compactContext, /BPMNDiagram|BPMNShape|Bounds|waypoint/);
  assert.equal(user.freeGenerationsLeft, 0);
});
