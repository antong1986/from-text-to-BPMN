import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  GenerateBpmnBody,
  GenerateBpmnXmlBody,
  UploadDocumentResponse,
} from "../../../lib/api-zod/src/generated/api.ts";

const maximumDescription = "x".repeat(100_000);

test("BPMN descriptions and uploaded document text accept 100,000 characters", () => {
  assert.equal(GenerateBpmnBody.parse({ description: maximumDescription }).description.length, 100_000);
  assert.equal(GenerateBpmnXmlBody.parse({ textPrompt: maximumDescription }).textPrompt.length, 100_000);
  assert.equal(UploadDocumentResponse.parse({ description: maximumDescription }).description.length, 100_000);
});

test("BPMN descriptions and uploaded document text reject more than 100,000 characters", () => {
  const oversized = `${maximumDescription}x`;
  assert.throws(() => GenerateBpmnBody.parse({ description: oversized }));
  assert.throws(() => GenerateBpmnXmlBody.parse({ textPrompt: oversized }));
  assert.throws(() => UploadDocumentResponse.parse({ description: oversized }));
});

test("the API accepts 10 MB JSON bodies and rejects extracted documents above the text limit", async () => {
  const app = await readFile(new URL("../src/app.ts", import.meta.url), "utf8");
  const routes = await readFile(new URL("../src/routes/text-to-bpmn.ts", import.meta.url), "utf8");
  const bpmnRoute = await readFile(new URL("../src/routes/bpmn.ts", import.meta.url), "utf8");
  const client = await readFile(new URL("../../text-to-bpmn-studio/src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /express\.json\(\{ limit: "10mb" \}\)/);
  assert.match(routes, /MAX_PROCESS_TEXT_LENGTH = 100_000/);
  assert.match(routes, /description\.length > MAX_PROCESS_TEXT_LENGTH/);
  assert.match(bpmnRoute, /MAX_PROMPT_LENGTH = 100_000/);
  assert.match(client, /maxLength=\{100000\}/);
  assert.match(client, /userInput\.length > 10000/);
});
