import test from "node:test";
import assert from "node:assert/strict";
import { buildCjmCsv, buildCjmMarkdown } from "../src/utils/cjmExports.ts";

const copy = {
  cjmTitle: "Customer Journey Map",
  cjmPersona: "Persona",
  cjmGoal: "Goal",
  cjmStage: "Stage",
  cjmActions: "Actions",
  cjmTouchpoints: "Touchpoints",
  cjmEmotions: "Emotions",
  cjmScore: "Score",
  cjmPainPoints: "Pain points",
  cjmOpportunities: "Opportunities",
};

const cjm = {
  hasHumanPersona: true,
  message: "Journey map generated.",
  persona: {
    name: '=HYPERLINK("https://example.invalid")',
    summary: "A customer completing a request.",
    goal: "Receive a decision.",
  },
  stages: [{
    stage: 'Review, "approve"',
    actions: ["Submit the request"],
    touchpoints: ["Web form"],
    emotions: { description: "Relieved", score: -2, emoji: "😟" },
    painPoints: ["Missing status updates"],
    opportunities: ["Send notifications"],
  }],
};

test("CJM Markdown export includes the persona and every journey-stage field", () => {
  const markdown = buildCjmMarkdown(cjm, copy);
  assert.match(markdown, /# Customer Journey Map/);
  assert.match(markdown, /A customer completing a request/);
  assert.match(markdown, /### Touchpoints\n- Web form/);
  assert.match(markdown, /Relieved \(-2\)/);
  assert.match(markdown, /### Opportunities\n- Send notifications/);
});

test("CJM CSV export starts with UTF-8 BOM, quotes cells, and prevents formula injection", () => {
  const csv = buildCjmCsv(cjm, copy);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(csv, /"'=HYPERLINK\(""https:\/\/example\.invalid""\)"/);
  assert.match(csv, /"Review, ""approve"""/);
  assert.match(csv, /,"-2",/);
  assert.ok(csv.includes("\r\n"));
});
