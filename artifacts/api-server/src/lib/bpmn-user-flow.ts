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
{"mermaid":"flowchart TD\\n  subgraph role_1[\\"Role\\"]\\n    screen_1[\\"Screen: ...\\"]\\n  end\\n  screen_1 -->|Action| screen_2","screens":[{"name":"Screen name","role":"User role","elements":["Key field or UI element"],"transitions":["Action / button → condition → next screen"]}]}
Requirements:
- Create screens only for human-facing BPMN User Tasks (including Manual Tasks). Never create screens for Service Tasks, Script Tasks, Send Tasks, or other automated background work.
- Include only human roles represented by BPMN lanes or pools that contain User Tasks. Group Mermaid nodes under a separate subgraph for each such role.
- Preserve role names exactly as supplied in the BPMN context; do not invent additional roles.
- Use concise output with no filler: screen names must be 2–4 words; put the key fields and controls in one short line per screen; keep transitions brief.
- Translate each user task into a screen state and user actions. Format each transition as Screen → Action/Button → Branch condition → Next screen.
- Preserve sequence, branching conditions, and the meaning of the BPMN. Automated steps may be omitted from the visible screens, but do not invent user actions or screens for them.
- The input is compact JSON, not XML. In it, p is a process name, pool is an optional participant name, r is the role-name list, n contains [node id, type, label, role index?], and e contains [source id, target id, optional branch condition]. Node types are U for human task, A for automated task, G for gateway, and E for event.
- Use Mermaid flowchart TD or LR syntax only. Write every subgraph or node declaration on its own line with the exact safe form id["Visible text"]. Put edges on separate lines. Never put literal parentheses (), square brackets [], braces {}, or double quotes inside subgraph or node text; rephrase those characters as words or punctuation.
- Use simple unique node ids, quote all visible node and subgraph labels, and do not include HTML, click directives, Mermaid init directives, or external links.
- The screens array must be a concise registry of the same screens present in the diagram. Each item must include a screen name, role, key interface elements, and transitions.
- Do not include pools or lanes without any User Tasks. If no human-facing task exists, return an empty screens array and a minimal flowchart.
- Return every sentence, Mermaid label, role, and screen element in the requested language.`;

export function buildBpmnUserFlowLanguageInstruction(language: "en" | "ru"): string {
  return language === "ru"
    ? "ЯЗЫК — ТОЛЬКО РУССКИЙ. Пиши на русском языке, сохраняя смысл подписей диаграммы. Все заголовки экранов, роли, элементы интерфейса, переходы и видимые подписи Mermaid должны быть русскими."
    : "LANGUAGE — ENGLISH ONLY. Write in English, preserving the BPMN meaning. All screen names, roles, UI elements, transitions, and visible Mermaid labels must be in English.";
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
  const value = parsed as { mermaid?: unknown; screens?: unknown };
  if (typeof value.mermaid !== "string" || !Array.isArray(value.screens)) {
    throw new Error("OpenRouter JSON must contain string mermaid and array screens fields.");
  }
  const flowchart = sanitizeMermaidNodeLabels(value.mermaid.trim());
  if (
    value.screens.length === 0 ||
    flowchart.length > 60_000 ||
    !/^flowchart\s+(?:TD|LR)\b/i.test(flowchart) ||
    !/^\s*subgraph\s+/im.test(flowchart) ||
    /^\s*(?:click\b|%%\s*\{init)/im.test(flowchart)
  ) {
    throw new Error("OpenRouter returned an invalid Mermaid flowchart or an empty screen list.");
  }
  return { ...value, mermaid: flowchart };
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
