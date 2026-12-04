import { BpmnModdle } from "bpmn-moddle";
import { hasValidGatewayStructure, type RefinementGraph } from "./bpmn-refinement";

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

function sameEdge(left: GraphEdge, right: GraphEdge): boolean {
  return left.from === right.from && left.to === right.to && (left.condition ?? "") === (right.condition ?? "");
}

export type SelectionEditIssue = "invalid-graph" | "invalid-gateway-structure" | "unchanged";

/**
 * Enforces the selection boundary: every unselected node keeps its id, type and name,
 * and every flow between two unselected nodes (that was not itself selected) is kept.
 * Returns the repaired graph or the reason it cannot be applied.
 */
export function enforceSelectionBoundary(
  original: XmlProcessGraph,
  selectedIds: ReadonlySet<string>,
  updated: RefinementGraph,
): { graph: RefinementGraph; restored: number } | { issue: SelectionEditIssue } {
  const updatedIds = new Set(updated.nodes.map((node) => node.id));
  if (updatedIds.size !== updated.nodes.length) return { issue: "invalid-graph" };

  let restored = 0;
  const originalById = new Map(original.graph.nodes.map((node) => [node.id, node]));
  const nodes: GraphNode[] = updated.nodes.map((node) => {
    const before = originalById.get(node.id);
    if (!before || selectedIds.has(node.id)) return node;
    const changed = before.type !== node.type || before.name !== node.name ||
      (before.gatewayType ?? null) !== (node.gatewayType ?? before.gatewayType ?? null) ||
      (before.eventType ?? null) !== (node.eventType ?? before.eventType ?? null);
    if (changed) restored += 1;
    return { ...before };
  });
  for (const before of original.graph.nodes) {
    if (!selectedIds.has(before.id) && !updatedIds.has(before.id)) {
      nodes.push({ ...before });
      restored += 1;
    }
  }

  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges: GraphEdge[] = updated.edges
    .filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to))
    .map((edge) => ({ from: edge.from, to: edge.to, ...(edge.condition ? { condition: edge.condition } : {}) }));
  if (edges.length !== updated.edges.length) return { issue: "invalid-graph" };

  // Flows between unselected nodes are frozen: restore them and drop any new flow the model added between them.
  const isFrozen = (edge: GraphEdge) =>
    originalById.has(edge.from) && originalById.has(edge.to) &&
    !selectedIds.has(edge.from) && !selectedIds.has(edge.to);
  const frozenOriginal = [...original.flows].filter(([flowId, edge]) => !selectedIds.has(flowId) && isFrozen(edge)).map(([, edge]) => edge);
  const result: GraphEdge[] = [];
  for (const edge of edges) {
    if (!isFrozen(edge)) { result.push(edge); continue; }
    const selectedFlow = [...original.flows].some(([flowId, flow]) => selectedIds.has(flowId) && flow.from === edge.from && flow.to === edge.to);
    if (selectedFlow) { result.push(edge); continue; }
    if (frozenOriginal.some((flow) => sameEdge(flow, edge))) continue;
    restored += 1; // unselected flow was rewired between untouched nodes
  }
  for (const flow of frozenOriginal) result.push({ ...flow });
  const nextEdges = result.filter((edge, index) => result.findIndex((other) => sameEdge(other, edge)) === index);

  const graph = { nodes, edges: nextEdges };
  if (hasValidGatewayStructure(original.graph) && !hasValidGatewayStructure(graph)) {
    return { issue: "invalid-gateway-structure" };
  }
  const canonical = (value: RefinementGraph) => JSON.stringify({
    nodes: [...value.nodes].map((node) => [node.id, node.type, node.name, node.gatewayType ?? "", node.eventType ?? ""]).sort(),
    edges: value.edges.map((edge) => `${edge.from}>${edge.to}:${edge.condition ?? ""}`).sort(),
  });
  if (canonical(graph) === canonical(original.graph)) return { issue: "unchanged" };
  return { graph, restored };
}

/** Validation for edits whose selection could not be matched to XML ids (no boundary to enforce). */
export function checkUnboundedSelectionEdit(
  original: XmlProcessGraph,
  updated: RefinementGraph,
): { graph: RefinementGraph; restored: number } | { issue: SelectionEditIssue } {
  const ids = new Set(updated.nodes.map((node) => node.id));
  if (ids.size !== updated.nodes.length || !updated.nodes.length) return { issue: "invalid-graph" };
  if (updated.edges.some((edge) => !ids.has(edge.from) || !ids.has(edge.to))) return { issue: "invalid-graph" };
  if (hasValidGatewayStructure(original.graph) && !hasValidGatewayStructure(updated)) {
    return { issue: "invalid-gateway-structure" };
  }
  const canonical = (value: RefinementGraph) => JSON.stringify({
    nodes: [...value.nodes].map((node) => [node.id, node.type, node.name, node.gatewayType ?? "", node.eventType ?? ""]).sort(),
    edges: value.edges.map((edge) => `${edge.from}>${edge.to}:${edge.condition ?? ""}`).sort(),
  });
  if (canonical(updated) === canonical(original.graph)) return { issue: "unchanged" };
  return { graph: updated, restored: 0 };
}

export function buildSelectionRule(selectedIds: string[]): string {
  return `Пользователь выделил конкретные элементы с ID: [${selectedIds.join(", ")}]. Внеси изменения ТОЛЬКО в эти элементы, их связи или добавь новые шаги строго в эту область согласно запросу. Категорически запрещено менять структуру, названия и координаты остальных невыделенных частей диаграммы`;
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
