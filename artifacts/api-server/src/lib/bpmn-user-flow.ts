import { BpmnModdle } from "bpmn-moddle";

type BpmnReference = { id?: string };
type BpmnLane = {
  id?: string;
  name?: string;
  flowNodeRef?: Array<string | BpmnReference>;
  childLaneSet?: { lanes?: BpmnLane[] };
};
type BpmnElement = {
  $type: string;
  id?: string;
  name?: string;
  flowElements?: BpmnElement[];
  laneSets?: Array<{ lanes?: BpmnLane[] }>;
  flowNodeRef?: Array<string | BpmnReference>;
  childLaneSet?: { lanes?: BpmnLane[] };
  sourceRef?: BpmnReference;
  targetRef?: BpmnReference;
  processRef?: BpmnReference;
  participants?: BpmnElement[];
  rootElements?: BpmnElement[];
};

const moddle = new BpmnModdle();

const nodeTypeByBpmnType: Record<string, string> = {
  "bpmn:StartEvent": "start",
  "bpmn:EndEvent": "end",
  "bpmn:Task": "userTask",
  "bpmn:UserTask": "userTask",
  "bpmn:ManualTask": "userTask",
  "bpmn:ReceiveTask": "userTask",
  "bpmn:ServiceTask": "serviceTask",
  "bpmn:SendTask": "serviceTask",
  "bpmn:ScriptTask": "serviceTask",
  "bpmn:BusinessRuleTask": "serviceTask",
  "bpmn:ExclusiveGateway": "gateway",
  "bpmn:ParallelGateway": "gateway",
  "bpmn:EventBasedGateway": "gateway",
  "bpmn:InclusiveGateway": "gateway",
  "bpmn:ComplexGateway": "gateway",
  "bpmn:IntermediateThrowEvent": "intermediateEvent",
  "bpmn:IntermediateCatchEvent": "intermediateEvent",
};

export interface BpmnUserFlowContext {
  processes: Array<{
    process: string;
    pool: string | null;
    roles: Array<{ name: string; userTaskIds: string[] }>;
    nodes: Array<{ id: string; type: string; name: string }>;
    edges: Array<{ from: string; to: string; condition?: string }>;
  }>;
  userTaskCount: number;
}

export type CompactBpmnUserFlowPrompt = {
  p: Array<{
    p: string;
    pool?: string;
    r: string[];
    n: Array<[string, "U" | "A" | "G" | "E", string, number?]>;
    e: Array<[string, string, string?]>;
  }>;
};

function referenceId(reference: string | BpmnReference): string | undefined {
  return typeof reference === "string" ? reference : reference.id;
}

function collectLanes(
  lanes: BpmnLane[] | undefined,
  parentName = "",
): Array<{ name: string; flowNodeIds: string[] }> {
  return (lanes ?? []).flatMap((lane) => {
    const name = [parentName, lane.name?.trim()].filter(Boolean).join(" / ");
    const current = lane.flowNodeRef?.map(referenceId).filter((id): id is string => Boolean(id)) ?? [];
    return [
      ...(name ? [{ name, flowNodeIds: current }] : []),
      ...collectLanes(lane.childLaneSet?.lanes, name),
    ];
  });
}

function collectProcessGraph(process: BpmnElement) {
  const nodes: Array<{ id: string; type: string; name: string }> = [];
  const edges: Array<{ from: string; to: string; condition?: string }> = [];
  const visit = (container: BpmnElement) => {
    for (const element of container.flowElements ?? []) {
      const type = nodeTypeByBpmnType[element.$type];
      if (type && element.id) {
        nodes.push({ id: element.id, type, name: element.name?.trim() || element.id });
      } else if (element.$type === "bpmn:SequenceFlow") {
        const from = element.sourceRef?.id;
        const to = element.targetRef?.id;
        if (from && to) edges.push({ from, to, ...(element.name ? { condition: element.name } : {}) });
      }
      if (element.flowElements) visit(element);
    }
  };
  visit(process);
  return { nodes, edges };
}

export async function parseBpmnUserFlowContext(xml: string): Promise<BpmnUserFlowContext> {
  const { rootElement } = await moddle.fromXML(xml) as unknown as { rootElement: BpmnElement };
  const rootElements = rootElement.rootElements ?? [];
  const processes = rootElements.filter((element) => element.$type === "bpmn:Process");
  if (!processes.length) throw new Error("No BPMN process found.");

  const participants = rootElements.flatMap((element) => element.$type === "bpmn:Collaboration"
    ? element.participants ?? []
    : element.$type === "bpmn:Participant"
      ? [element]
      : []);
  let userTaskCount = 0;
  const context = processes.map((process) => {
    const participant = participants.find((item) => item.processRef?.id === process.id);
    const laneMembership = collectLanes(process.laneSets?.flatMap((set) => set.lanes ?? []));
    const { nodes, edges } = collectProcessGraph(process);
    const userTaskIds = new Set(nodes.filter((node) => node.type === "userTask").map((node) => node.id));
    userTaskCount += userTaskIds.size;

    const roles = laneMembership
      .map((lane) => ({
        name: lane.name,
        userTaskIds: lane.flowNodeIds.filter((id) => userTaskIds.has(id)),
      }))
      .filter((lane) => lane.userTaskIds.length > 0);
    const assignedTaskIds = new Set(roles.flatMap((role) => role.userTaskIds));
    const unassigned = [...userTaskIds].filter((id) => !assignedTaskIds.has(id));
    if (unassigned.length) {
      roles.push({
        name: participant?.name?.trim() || process.name?.trim() || "User",
        userTaskIds: unassigned,
      });
    }

    return {
      process: process.name?.trim() || process.id || "Process",
      pool: participant?.name?.trim() || null,
      roles,
      nodes,
      edges,
    };
  });
  return { processes: context, userTaskCount };
}

export function buildCompactBpmnUserFlowPrompt(
  context: BpmnUserFlowContext,
): CompactBpmnUserFlowPrompt {
  return {
    p: context.processes.map((process) => {
      const nodeIds = new Map(process.nodes.map((node, index) => [node.id, `n${index + 1}`]));
      const roleIndexes = new Map<string, number>();
      process.roles.forEach((role, index) => {
        for (const taskId of role.userTaskIds) roleIndexes.set(taskId, index);
      });
      const typeCode: Record<string, "U" | "A" | "G" | "E"> = {
        userTask: "U",
        serviceTask: "A",
        gateway: "G",
        start: "E",
        end: "E",
        intermediateEvent: "E",
      };
      return {
        p: process.process,
        ...(process.pool ? { pool: process.pool } : {}),
        r: process.roles.map((role) => role.name),
        n: process.nodes.map((node) => {
          const tuple: [string, "U" | "A" | "G" | "E", string, number?] = [
            nodeIds.get(node.id) ?? node.id,
            typeCode[node.type] ?? "A",
            node.name,
          ];
          const roleIndex = roleIndexes.get(node.id);
          if (roleIndex !== undefined) tuple.push(roleIndex);
          return tuple;
        }),
        e: process.edges.flatMap((edge) => {
          const from = nodeIds.get(edge.from);
          const to = nodeIds.get(edge.to);
          return from && to
            ? [[from, to, ...(edge.condition ? [edge.condition] : [])] as [string, string, string?]]
            : [];
        }),
      };
    }),
  };
}

export const BPMN_USER_FLOW_SYSTEM_PROMPT = `You are a UI/UX analyst translating BPMN business processes into user-facing flows.
Return only valid JSON, with no Markdown fences or commentary, matching this shape:
{"mermaid":"flowchart TD\\n  subgraph role_1[\\"Role\\"]\\n    action_1[\\"Review request\\"]\\n  end\\n  decision_1{\\"Funds available?\\"}\\n  action_1 --> decision_1\\n  decision_1 -->|Yes| action_2[\\"Continue process\\"]\\n  decision_1 -->|No| denied[\\"End: insufficient funds\\"]"}
Requirements:
- Generate only a process flow diagram; do not produce UI layouts, wireframes, or control specifications.
- Group human actions under the BPMN roles supplied in lanes or pools. Do not invent roles.
- Preserve role names exactly as supplied in the BPMN context; do not invent additional roles.
- Use concise output with no filler. Represent BPMN tasks as short action steps, gateway branches with their conditions, and sequence flows as transitions.
- Preserve sequence, branching conditions, and the meaning of the BPMN. Include automated steps when needed to preserve the process logic; do not invent actions.
- The input is compact JSON, not XML. In it, p is a process name, pool is an optional participant name, r is the role-name list, n contains [node id, type, label, role index?], and e contains [source id, target id, optional branch condition]. Node types are U for human task, A for automated task, G for gateway, and E for event.
- Begin with exactly flowchart TD and keep the process direction from top to bottom. Never use LR.
- Write each subgraph and node declaration on its own line, and each edge on its own line.
- Render every gateway or other question/condition as a diamond using exactly id{"Question or condition?"}. Never use a rectangle for a decision.
- Render every ordinary action or interface step as a rectangle using exactly id["Action text"].
- Every outgoing edge from a diamond MUST have a short, visible branch label. Use the BPMN sequence-flow condition when supplied; otherwise use localized Yes/No or Да/Нет labels that match the condition. Example: decision_1 -->|Yes| action_1 and decision_1 -->|No| denied_1.
- Use only the one-way arrow -->. Never use <--> or ---, or any other arrow/connector style.
- Do not draw edges back to earlier steps unless the BPMN explicitly contains a loop or waiting cycle. Rejected, declined, and insufficient-resource branches must end in a terminal result instead of returning to the decision.
- Use a distinct, simple node id for every node; quote every visible node and subgraph label. Keep Mermaid syntax characters such as parentheses, square brackets, braces, and double quotes out of visible text; rephrase them.
- Use simple unique node ids, quote all visible node and subgraph labels, and do not include HTML, click directives, Mermaid init directives, or external links.
- Do not include pools or lanes without human tasks. If no human-facing task exists, return a minimal flowchart.
- Return every Mermaid label, role, action, and branch condition in the requested language.`;

export function buildBpmnUserFlowLanguageInstruction(language: "en" | "ru"): string {
  return language === "ru"
    ? "ЯЗЫК — ТОЛЬКО РУССКИЙ. Пиши на русском языке, сохраняя смысл BPMN. Все роли, действия, ветвления и видимые подписи Mermaid должны быть русскими."
    : "LANGUAGE — ENGLISH ONLY. Write in English, preserving the BPMN meaning. All roles, actions, branches, and visible Mermaid labels must be in English.";
}

function extractJsonObject(content: string): string | null {
  const text = content.replace(/^\uFEFF/, "").trim();
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = (fence?.[1] ?? text).trim();
  const start = candidate.indexOf("{");
  if (start < 0) return null;

  let depth = 0;
  let insideString = false;
  let escaped = false;
  for (let index = start; index < candidate.length; index += 1) {
    const character = candidate[index];
    if (insideString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === "\"") insideString = false;
      continue;
    }
    if (character === "\"") insideString = true;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return candidate.slice(start, index + 1);
    }
  }
  return null;
}

function sanitizeMermaidNodeLabels(flowchart: string): string {
  return flowchart.split("\n").map((line) => {
    const declaration = /^(\s*(?:subgraph\s+)?[\w-]+\s*\[")(.+)("\]\s*)$/i.exec(line);
    if (!declaration) return line;
    const text = declaration[2]
      .replace(/[()[\]{}"]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return `${declaration[1]}${text || "Screen"}${declaration[3]}`;
  }).join("\n");
}

function hasInvalidUserFlowEdges(flowchart: string): boolean {
  const lines = flowchart.split(/\r?\n/);
  const diamondIds = new Set(
    lines.flatMap((line) => {
      const match = /^\s*([\w-]+)\s*\{\s*"[^"\n]*"\s*\}\s*$/.exec(line);
      return match ? [match[1]] : [];
    }),
  );

  for (const line of lines) {
    const structuralLine = line
      .replace(/\[\s*"[^"]*"\s*\]/g, "")
      .replace(/\{\s*"[^"]*"\s*\}/g, "")
      .replace(/\|[^|]*\|/g, "");
    if (/(?:<-->|<--|---|==>|-\.\->|<-\.-)/.test(structuralLine)) return true;
    const edge = /^\s*([\w-]+)\s+-->\s*(?:\|([^|\n]+)\|\s*)?([\w-]+)/.exec(line);
    if (edge && diamondIds.has(edge[1]) && !edge[2]?.trim()) return true;
  }
  return false;
}

export function parseBpmnUserFlowResponse(content: string): unknown {
  const normalized = extractJsonObject(content);
  if (!normalized) throw new Error("OpenRouter response did not contain a complete JSON object.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(normalized);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown JSON parsing error";
    throw new Error(`OpenRouter returned invalid JSON: ${detail}`);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("OpenRouter JSON response must be an object.");
  }
  const value = parsed as { mermaid?: unknown };
  if (typeof value.mermaid !== "string") {
    throw new Error("OpenRouter JSON must contain a string mermaid field.");
  }
  const flowchart = sanitizeMermaidNodeLabels(value.mermaid.trim());
  if (
    flowchart.length > 60_000 ||
    !/^flowchart\s+TD\b/i.test(flowchart) ||
    !/^\s*subgraph\s+/im.test(flowchart) ||
    /^\s*(?:click\b|%%\s*\{init)/im.test(flowchart) ||
    hasInvalidUserFlowEdges(flowchart)
  ) {
    throw new Error("OpenRouter returned an invalid Mermaid flowchart; use top-down layout and labeled one-way diamond branches.");
  }
  return { mermaid: flowchart };
}

export function detectUserFlowLanguage(
  context: BpmnUserFlowContext,
  interfaceLanguage: "en" | "ru",
): "en" | "ru" {
  const labels = context.processes.flatMap((process) => [
    ...process.roles.map((role) => role.name).filter((name) => name !== "User"),
    ...process.nodes.filter((node) => node.name !== node.id).map((node) => node.name),
    ...process.edges.map((edge) => edge.condition ?? ""),
  ]).filter((label) => label.trim()).join("\n");
  if (!labels.trim()) return interfaceLanguage;
  const cyrillicCount = [...labels.matchAll(/\p{Script=Cyrillic}/gu)].length;
  const latinCount = [...labels.matchAll(/\p{Script=Latin}/gu)].length;
  return cyrillicCount > latinCount ? "ru" : "en";
}
