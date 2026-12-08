import type { BpmnCjmResponse } from "@workspace/api-client-react";
import type { StudioCopy } from "../i18n";

export function buildCjmMarkdown(data: BpmnCjmResponse, copy: StudioCopy): string {
  const lines = [`# ${copy.cjmTitle}`, "", `> ${data.message}`, ""];
  if (data.persona) {
    lines.push(
      `## ${copy.cjmPersona}`,
      "",
      `**${data.persona.name}**`,
      "",
      data.persona.summary,
      "",
      `**${copy.cjmGoal}:** ${data.persona.goal}`,
      "",
    );
  }
  data.stages.forEach((stage) => {
    lines.push(`## ${stage.stage}`, "", `### ${copy.cjmActions}`, ...stage.actions.map((item) => `- ${item}`), "");
    lines.push(`### ${copy.cjmTouchpoints}`, ...stage.touchpoints.map((item) => `- ${item}`), "");
    lines.push(
      `### ${copy.cjmEmotions}`,
      `- ${stage.emotions.emoji} ${stage.emotions.description} (${stage.emotions.score > 0 ? "+" : ""}${stage.emotions.score})`,
      "",
    );
    lines.push(`### ${copy.cjmPainPoints}`, ...stage.painPoints.map((item) => `- ${item}`), "");
    lines.push(`### ${copy.cjmOpportunities}`, ...stage.opportunities.map((item) => `- ${item}`), "");
  });
  return lines.join("\n");
}

function csvCell(value: string | number): string {
  const text = String(value);
  const safeText = typeof value === "string" && /^[\s]*[=+\-@]/.test(text)
    ? `'${text}`
    : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

const joined = (values: string[]) => values.join("; ");

export function buildCjmCsv(data: BpmnCjmResponse, copy: StudioCopy): string {
  const headers = [
    copy.cjmPersona,
    copy.cjmGoal,
    copy.cjmStage,
    copy.cjmActions,
    copy.cjmTouchpoints,
    copy.cjmEmotions,
    copy.cjmScore,
    copy.cjmPainPoints,
    copy.cjmOpportunities,
  ];
  const rows = data.stages.map((stage) => [
    data.persona?.name ?? "",
    data.persona?.goal ?? "",
    stage.stage,
    joined(stage.actions),
    joined(stage.touchpoints),
    stage.emotions.description,
    stage.emotions.score,
    joined(stage.painPoints),
    joined(stage.opportunities),
  ]);
  return `\uFEFF${[headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
}
