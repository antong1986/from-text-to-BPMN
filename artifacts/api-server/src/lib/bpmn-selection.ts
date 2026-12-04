import { BpmnModdle } from "bpmn-moddle";
import type { RefinementGraph } from "./bpmn-refinement";

const moddle = new BpmnModdle();

type GraphNode = RefinementGraph["nodes"][number];
type GraphEdge = RefinementGraph["edges"][number];

const NODE_TYPE_BY_BPMN: Record<string, string> = {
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

type ModdleElement = {
  $type: string;
  id?: string;
  name?: string;
  flowElements?: ModdleElement[];
  sourceRef?: { id?: string };
  targetRef?: { id?: string };
  rootElements?: ModdleElement[];
};

export interface XmlProcessGraph {
  graph: RefinementGraph;
  /** sequenceFlow XML id → edge (endpoints are XML node ids). */
  flows: Map<string, GraphEdge>;
}

/** Converts BPMN XML into a graph whose node ids are the XML element ids. */
export async function parseXmlProcessGraph(xml: string): Promise<XmlProcessGraph> {
  const { rootElement } = await moddle.fromXML(xml) as unknown as { rootElement: ModdleElement };
  const process = rootElement.rootElements?.find((element) => element.$type === "bpmn:Process");
  if (!process) throw new Error("No BPMN process found.");

  const nodes: GraphNode[] = [];
  const sequenceFlows: ModdleElement[] = [];
  const visit = (container: ModdleElement) => {
    for (const element of container.flowElements ?? []) {
      const type = NODE_TYPE_BY_BPMN[element.$type];
      if (type && element.id) {
        nodes.push({
          id: element.id,
          type,
          name: element.name ?? "",
          ...(element.$type === "bpmn:ParallelGateway" ? { gatewayType: "parallel" as const } : {}),
          ...(element.$type === "bpmn:ExclusiveGateway" ? { gatewayType: "exclusive" as const } : {}),
          ...(element.$type === "bpmn:IntermediateThrowEvent" ? { eventType: "throw" as const } : {}),
          ...(element.$type === "bpmn:IntermediateCatchEvent" ? { eventType: "catch" as const } : {}),
        });
      } else if (element.$type === "bpmn:SequenceFlow") {
        sequenceFlows.push(element);
      }
      if (element.flowElements) visit(element);
    }
  };
  visit(process);

  const nodeIds = new Set(nodes.map((node) => node.id));
  const flows = new Map<string, GraphEdge>();
  for (const flow of sequenceFlows) {
    const from = flow.sourceRef?.id, to = flow.targetRef?.id;
    if (!flow.id || !from || !to || !nodeIds.has(from) || !nodeIds.has(to)) continue;
    flows.set(flow.id, { from, to, ...(flow.name ? { condition: flow.name } : {}) });
  }
  return { graph: { nodes, edges: [...flows.values()] }, flows };
}

/**
 * Selection edits intentionally skip process-semantic checks. Only validate that the graph
 * can be serialized safely: unique node ids and edges that reference existing nodes.
 */
export function validateSelectionGraph(
  updated: RefinementGraph,
): { graph: RefinementGraph } | { issue: "invalid-graph" } {
  const ids = new Set(updated.nodes.map((node) => node.id));
  if (ids.size !== updated.nodes.length || !updated.nodes.length || [...ids].some((id) => !id.trim())) {
    return { issue: "invalid-graph" };
  }
  if (updated.edges.some((edge) => !ids.has(edge.from) || !ids.has(edge.to))) {
    return { issue: "invalid-graph" };
  }
  return { graph: updated };
}

export function buildSelectionRule(selectedIds: string[]): string {
  return `Пользователь выделил область для правки (ID: [${selectedIds.join(", ")}]). Ты имеешь полную свободу добавлять, удалять или заменять элементы и связи внутри этой зоны, а также сдвигать соседние невыделенные блоки вправо или вниз, чтобы освободить место для новых шагов и сохранить аккуратные стрелки.`;
}

export interface SelectedElementDescriptor {
  id: string;
  name?: string;
  type?: string;
}

const normalizeName = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Resolves selected canvas elements to XML ids: first by id (label ids map to their element),
 * then by visible name. Unresolved descriptors are returned so they can still be described to the model.
 */
export function resolveSelectedElements(
  original: XmlProcessGraph,
  ids: readonly string[],
  elements: readonly SelectedElementDescriptor[] = [],
): { matchedIds: string[]; unresolved: SelectedElementDescriptor[] } {
  const knownIds = new Set([...original.graph.nodes.map((node) => node.id), ...original.flows.keys()]);
  const descriptors = new Map<string, SelectedElementDescriptor>();
  for (const id of ids) {
    const clean = id.trim().replace(/_label$/, "");
    if (clean && !descriptors.has(clean)) descriptors.set(clean, { id: clean });
  }
  for (const element of elements) {
    const clean = element.id.trim().replace(/_label$/, "");
    if (!clean) continue;
    descriptors.set(clean, { ...descriptors.get(clean), ...element, id: clean });
  }

  const matched = new Set<string>();
  const unresolved: SelectedElementDescriptor[] = [];
  for (const descriptor of descriptors.values()) {
    if (knownIds.has(descriptor.id)) { matched.add(descriptor.id); continue; }
    const name = descriptor.name ? normalizeName(descriptor.name) : "";
    const byName = name ? original.graph.nodes.filter((node) => normalizeName(node.name) === name) : [];
    if (byName.length === 1) { matched.add(byName[0].id); continue; }
    if (descriptor.type === "label" || /^bpmn:(Process|Collaboration|Participant|Lane)$/.test(descriptor.type ?? "")) continue;
    unresolved.push(descriptor);
  }
  return { matchedIds: [...matched], unresolved };
}

export function describeSelectedElements(elements: readonly SelectedElementDescriptor[]): string {
  return elements.map((element) => {
    const name = element.name?.trim();
    const type = element.type?.replace(/^bpmn:/, "");
    return name ? `"${name}" (ID: ${element.id}${type ? `, ${type}` : ""})` : `${element.id}${type ? ` (${type})` : ""}`;
  }).join(", ");
}

export function buildUnresolvedSelectionRule(elements: readonly SelectedElementDescriptor[]): string {
  return `Пользователь выделил на холсте элементы со следующими названиями/ID: [${describeSelectedElements(elements)}]. Внеси изменения точечно в эту часть процесса, не трогая остальную схему`;
}
