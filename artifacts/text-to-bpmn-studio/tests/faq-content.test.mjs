import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("FAQ explains Customer Journey Map generation and exports in both languages", async () => {
  const source = await readFile(new URL("../src/components/faqContent.ts", import.meta.url), "utf8");
  assert.match(source, /How do I create a Customer Journey Map\?/);
  assert.match(source, /Generate CJM/);
  assert.match(source, /Markdown or CSV/);
  assert.match(source, /human participant/);
  assert.match(source, /Как сформировать карту пути клиента\?/);
  assert.match(source, /Markdown или CSV/);
  assert.match(source, /участник-человек/);
});
