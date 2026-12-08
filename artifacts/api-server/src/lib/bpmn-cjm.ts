import type { BpmnUserFlowContext } from "./bpmn-user-flow";

type CjmLanguage = "en" | "ru";

const nodeTypeCode: Record<string, "human" | "automatic" | "decision" | "event"> = {
  userTask: "human",
  serviceTask: "automatic",
  gateway: "decision",
  start: "event",
  end: "event",
  intermediateEvent: "event",
};

export function buildCompactBpmnCjmContext(context: BpmnUserFlowContext) {
  return {
    processes: context.processes.map((process) => {
      const nodeIds = new Map(process.nodes.map((node, index) => [node.id, `n${index + 1}`]));
      return {
        process: process.process,
        ...(process.pool ? { pool: process.pool } : {}),
        roles: process.roles.map((role) => ({
          name: role.name,
          tasks: role.userTaskIds
            .map((id) => nodeIds.get(id))
            .filter((id): id is string => Boolean(id)),
        })),
        nodes: process.nodes.map((node) => [
          nodeIds.get(node.id) ?? node.id,
          nodeTypeCode[node.type] ?? "automatic",
          node.name,
        ]),
        edges: process.edges.flatMap((edge) => {
          const from = nodeIds.get(edge.from);
          const to = nodeIds.get(edge.to);
          return from && to
            ? [[from, to, ...(edge.condition ? [edge.condition] : [])]]
            : [];
        }),
      };
    }),
  };
}

export const BPMN_CJM_SYSTEM_PROMPT = `You are a customer-journey analyst. Build a Customer Journey Map (CJM) for one human persona from the supplied BPMN process.
Return only one valid JSON object, without Markdown fences or commentary, matching this exact shape:
{"hasHumanPersona":true,"message":"CJM generated.","persona":{"name":"Customer","summary":"A customer submitting a service request.","goal":"Get the request approved and fulfilled."},"stages":[{"stage":"Submit request","actions":["Complete and submit the form"],"touchpoints":["Web form"],"emotions":{"description":"Hopeful but uncertain","score":0,"emoji":"😐"},"painPoints":["Required information may be unclear"],"opportunities":["Show examples beside complex fields"]}]}

Requirements:
- Derive the key external or internal human persona from BPMN user tasks and named lanes. Do not treat an API, service, worker, or other automated actor as a human.
- If the process has no human participants or human tasks, return {"hasHumanPersona":false,"message":"A CJM can only be built for a process that involves a person.","persona":null,"stages":[]}.
- For a human persona, return exactly 4 to 7 sequential stages, covering the person's journey from entry to outcome.
- Every stage must have a short name, 1-3 concrete user actions, relevant touchpoints, an emotional description, an integer score from -2 to +2, one matching emoji, and grounded pain points and improvement opportunities.
- Base stages and actions on BPMN user tasks, sequence, and gateway conditions. Use gateway rejections, manual checks, waits, or handoffs as evidence for potential pain points; do not present invented assumptions as facts.
- Opportunities must be specific, practical improvements tied to a stage, such as clearer guidance, progress feedback, notifications, or reduced duplicate entry.
- Do not invent extra actors, process steps, channels, or outcomes. Keep all content concise.
- The input is compact process JSON extracted from BPMN semantics. BPMN diagram coordinates and BPMN-DI data are intentionally excluded.
- Match the requested language for the persona, stages, actions, touchpoints, emotions, pain points, opportunities, and message.
- In the human-persona case, set persona to an object and message to a short success message. In the no-human case, persona must be null and stages must be empty.`;

export function buildBpmnCjmLanguageInstruction(language: CjmLanguage): string {
  return language === "ru"
    ? "ЯЗЫК — РУССКИЙ. Все поля ответа должны быть написаны по-русски. Имена технологий и систем можно сохранять в исходном написании."
    : "LANGUAGE — ENGLISH. Write every response field in English. Preserve technology and system names as written in the BPMN.";
}

function extractJsonObject(content: string): string | null {
  const text = content.replace(/^\uFEFF/, "").trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  const candidate = (fenced?.[1] ?? text).trim();
  const start = candidate.indexOf("{");
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < candidate.length; index += 1) {
    const character = candidate[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === "\"") inString = false;
      continue;
    }
    if (character === "\"") inString = true;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return candidate.slice(start, index + 1);
    }
  }
  return null;
}

export function parseBpmnCjmResponse(content: string): unknown {
  const json = extractJsonObject(content);
  if (!json) throw new Error("The AI response did not contain a complete CJM JSON object.");
  try {
    return JSON.parse(json) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown JSON parsing error";
    throw new Error(`The AI returned invalid CJM JSON: ${detail}`);
  }
}
