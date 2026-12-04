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

export function buildSelectionRule(selectedIds: string[]): string {
  return `Пользователь выделил область для правки (ID: [${selectedIds.join(", ")}]). Ты имеешь полную свободу добавлять, удалять или заменять элементы и связи внутри этой зоны, а также сдвигать соседние невыделенные блоки вправо или вниз, чтобы освободить место для новых шагов и сохранить аккуратные стрелки.`;
}

export interface SelectedElementDescriptor {
  id: string;
  name?: string;
  type?: string;
  sourceId?: string;
  targetId?: string;
}

export interface BpmnSelectionEditOperation {
  op: "update" | "insert_between" | "append" | "remove" | "add_xor_branch" | "wrap_parallel";
  id?: string;
  elementName?: string;
  sourceId?: string;
  targetId?: string;
  sourceName?: string;
  targetName?: string;
  name?: string;
  type?: GraphNode["type"];
  gatewayType?: "exclusive" | "parallel";
  eventType?: "catch" | "throw";
  condition?: string;
  afterId?: string;
  afterName?: string;
  nextId?: string;
  nextName?: string;
  gatewayName?: string;
  mainCondition?: string;
  branchCondition?: string;
  branchElements?: Array<{
    type: "end" | "intermediateEvent" | "userTask" | "serviceTask" | "gateway";
    name: string;
    gatewayType?: "exclusive" | "parallel";
    eventType?: "catch" | "throw";
  }>;
  elementId?: string;
  elementIds?: string[];
  elementNames?: string[];
  parallelBranches?: Array<{
    type: "end" | "intermediateEvent" | "userTask" | "serviceTask" | "gateway";
    name: string;
    gatewayType?: "exclusive" | "parallel";
    eventType?: "catch" | "throw";
  }>;
}

type SelectionFlowContext = {
  id: string;
  from: { id: string; name: string; type: string };
  to: { id: string; name: string; type: string };
  condition?: string;
  selected: boolean;
};

export interface BpmnSelectionContext {
  selected: Array<GraphNode & {
    incoming: SelectionFlowContext[];
    outgoing: SelectionFlowContext[];
  }>;
  neighbors: Array<GraphNode & {
    incoming: SelectionFlowContext[];
    outgoing: SelectionFlowContext[];
  }>;
  selectedFlows: SelectionFlowContext[];
  connections: SelectionFlowContext[];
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
    if (descriptor.sourceId && descriptor.targetId) {
      const matchingFlows = [...original.flows.entries()].filter(([, flow]) =>
        flow.from === descriptor.sourceId && flow.to === descriptor.targetId,
      );
      if (matchingFlows.length === 1) {
        matched.add(matchingFlows[0][0]);
        continue;
      }
    }
    const name = descriptor.name ? normalizeName(descriptor.name) : "";
    const byName = name ? original.graph.nodes.filter((node) => normalizeName(node.name) === name) : [];
    if (byName.length === 1) { matched.add(byName[0].id); continue; }
    if (descriptor.type === "label" || /^bpmn:(Process|Collaboration|Participant|Lane)$/.test(descriptor.type ?? "")) continue;
    unresolved.push(descriptor);
  }
  return { matchedIds: [...matched], unresolved };
}

/** Build only the selected nodes, direct neighbors, and their local flow context for the AI. */
export function buildBpmnSelectionContext(
  original: XmlProcessGraph,
  selectedIds: readonly string[],
): BpmnSelectionContext {
  const selectedNodeIds = new Set(selectedIds.filter((id) =>
    original.graph.nodes.some((node) => node.id === id),
  ));
  const selectedFlowIds = new Set(selectedIds.filter((id) => original.flows.has(id)));
  const nodeById = new Map(original.graph.nodes.map((node) => [node.id, node]));
  const oneHopIds = new Set(selectedNodeIds);

  for (const flowId of selectedFlowIds) {
    const flow = original.flows.get(flowId);
    if (flow) {
      oneHopIds.add(flow.from);
      oneHopIds.add(flow.to);
    }
  }
  for (const flow of original.graph.edges) {
    if (selectedNodeIds.has(flow.from)) oneHopIds.add(flow.to);
    if (selectedNodeIds.has(flow.to)) oneHopIds.add(flow.from);
  }

  const localFlows = [...original.flows.entries()]
    .filter(([id, flow]) =>
      selectedFlowIds.has(id) || oneHopIds.has(flow.from) || oneHopIds.has(flow.to),
    );
  const flowContext = new Map<string, SelectionFlowContext>();
  for (const [id, flow] of localFlows) {
    const from = nodeById.get(flow.from);
    const to = nodeById.get(flow.to);
    if (!from || !to) continue;
    flowContext.set(id, {
      id,
      from: { id: from.id, name: from.name, type: from.type },
      to: { id: to.id, name: to.name, type: to.type },
      ...(flow.condition ? { condition: flow.condition } : {}),
      selected: selectedFlowIds.has(id),
    });
  }
  const withFlows = (id: string) => {
    const node = nodeById.get(id);
    if (!node) return null;
    return {
      ...node,
      incoming: [...flowContext.values()].filter((flow) => flow.to.id === id),
      outgoing: [...flowContext.values()].filter((flow) => flow.from.id === id),
    };
  };

  const selected = [...selectedNodeIds].map(withFlows).filter((node): node is NonNullable<typeof node> => Boolean(node));
  const neighbors = [...oneHopIds]
    .filter((id) => !selectedNodeIds.has(id))
    .map(withFlows)
    .filter((node): node is NonNullable<typeof node> => Boolean(node));
  const selectedFlows = [...selectedFlowIds]
    .map((id) => flowContext.get(id))
    .filter((flow): flow is SelectionFlowContext => Boolean(flow));

  return { selected, neighbors, selectedFlows, connections: [...flowContext.values()] };
}

/** Reject operations that target elements outside the selected area or its immediate boundary. */
export function validateBpmnSelectionOperations(
  operations: readonly BpmnSelectionEditOperation[],
  original: XmlProcessGraph,
  selectedIds: readonly string[],
  selectedElements: readonly SelectedElementDescriptor[] = [],
): boolean {
  if (operations.length > 20) return false;
  const operationKeys = new Set<string>();
  for (const operation of operations) {
    const key = operation.op === "insert_between"
      ? `flow:${operation.sourceId}>${operation.targetId}`
      : operation.op === "append"
        ? `append:${operation.sourceId}>${operation.targetId ?? ""}:${operation.name ?? ""}`
        : operation.op === "add_xor_branch"
          ? `xor:${operation.afterId}>${operation.nextId}`
          : operation.op === "wrap_parallel"
            ? `parallel:${[...(operation.elementIds ?? []), ...(operation.elementId ? [operation.elementId] : [])].join(",")}`
        : `${operation.op}:${operation.id ?? ""}`;
    if (operationKeys.has(key)) return false;
    operationKeys.add(key);
  }
  const selectedNodeIds = new Set(selectedIds.filter((id) =>
    original.graph.nodes.some((node) => node.id === id),
  ));
  const selectedFlowIds = new Set(selectedIds.filter((id) => original.flows.has(id)));
  const selectedNodeIdsIncludingFlowEndpoints = new Set(selectedNodeIds);
  for (const id of selectedFlowIds) {
    const flow = original.flows.get(id);
    if (flow) {
      selectedNodeIdsIncludingFlowEndpoints.add(flow.from);
      selectedNodeIdsIncludingFlowEndpoints.add(flow.to);
    }
  }
  const boundaryNodeIds = new Set(selectedNodeIdsIncludingFlowEndpoints);
  for (const edge of original.graph.edges) {
    if (selectedNodeIds.has(edge.from)) boundaryNodeIds.add(edge.to);
    if (selectedNodeIds.has(edge.to)) boundaryNodeIds.add(edge.from);
  }
  const rawBoundaryIds = new Set<string>();
  const selectedFlowPairs = new Set<string>();
  for (const element of selectedElements) {
    rawBoundaryIds.add(element.id);
    if (element.sourceId) rawBoundaryIds.add(element.sourceId);
    if (element.targetId) rawBoundaryIds.add(element.targetId);
    if (element.sourceId && element.targetId) {
      selectedFlowPairs.add(`${element.sourceId}>${element.targetId}`);
    }
  }
  const matchesRawSelection = (id?: string, name?: string) => {
    const normalizedName = name ? normalizeName(name) : "";
    return selectedElements.some((element) =>
      (id !== undefined && element.id === id) ||
      (normalizedName !== "" && normalizeName(element.name ?? "") === normalizedName),
    );
  };
  const matchesRawBoundary = (id?: string, name?: string) => {
    const normalizedName = name ? normalizeName(name) : "";
    return Boolean((id && rawBoundaryIds.has(id)) || selectedElements.some((element) =>
      normalizedName !== "" && normalizeName(element.name ?? "") === normalizedName,
    ));
  };
  const resolveNodeId = (id?: string, name?: string) => {
    if (id && original.graph.nodes.some((node) => node.id === id)) return id;
    const normalizedName = name ? normalizeName(name) : "";
    if (!normalizedName) return undefined;
    const matches = original.graph.nodes.filter((node) => normalizeName(node.name) === normalizedName);
    return matches.length === 1 ? matches[0].id : undefined;
  };
  const resolveFlowId = (id?: string, name?: string) => {
    if (id && original.flows.has(id)) return id;
    const normalizedName = name ? normalizeName(name) : "";
    if (!normalizedName) return undefined;
    const matches = [...original.flows.entries()].filter(([, edge]) =>
      normalizeName(edge.condition ?? "") === normalizedName,
    );
    return matches.length === 1 ? matches[0][0] : undefined;
  };

  for (const operation of operations) {
    if (operation.op === "update") {
      const nodeId = selectedNodeIds.has(operation.id ?? "")
        ? operation.id
        : resolveNodeId(operation.id, operation.elementName);
      const flowId = selectedFlowIds.has(operation.id ?? "")
        ? operation.id
        : resolveFlowId(operation.id, operation.elementName);
      if ((!nodeId || !selectedNodeIds.has(nodeId)) &&
        (!flowId || !selectedFlowIds.has(flowId)) &&
        !matchesRawSelection(operation.id, operation.elementName)) return false;
      if (operation.name === undefined && operation.type === undefined &&
        operation.gatewayType === undefined && operation.eventType === undefined &&
        operation.condition === undefined) return false;
      if (flowId && selectedFlowIds.has(flowId) &&
        (operation.type !== undefined || operation.gatewayType !== undefined || operation.eventType !== undefined)) return false;
      continue;
    }
    if (operation.op === "remove") {
      const nodeId = selectedNodeIds.has(operation.id ?? "")
        ? operation.id
        : resolveNodeId(operation.id, operation.elementName);
      const flowId = selectedFlowIds.has(operation.id ?? "")
        ? operation.id
        : resolveFlowId(operation.id, operation.elementName);
      if ((!nodeId || !selectedNodeIds.has(nodeId)) &&
        (!flowId || !selectedFlowIds.has(flowId)) &&
        !matchesRawSelection(operation.id, operation.elementName)) return false;
      continue;
    }
    if (operation.op === "insert_between") {
      const sourceId = resolveNodeId(operation.sourceId, operation.sourceName);
      const targetId = resolveNodeId(operation.targetId, operation.targetName);
      const isKnownConnection = Boolean(sourceId && targetId &&
        boundaryNodeIds.has(sourceId) && boundaryNodeIds.has(targetId) &&
        original.graph.edges.filter((edge) => edge.from === sourceId && edge.to === targetId).length === 1);
      if (!isKnownConnection &&
        !selectedFlowPairs.has(`${operation.sourceId}>${operation.targetId}`)) return false;
      continue;
    }
    if (operation.op === "append") {
      const sourceId = resolveNodeId(operation.sourceId, operation.sourceName);
      const targetId = operation.targetId === undefined
        ? undefined
        : resolveNodeId(operation.targetId, operation.targetName);
      if (!sourceId || !boundaryNodeIds.has(sourceId) ||
        (operation.targetId !== undefined && (!targetId || !boundaryNodeIds.has(targetId)))) {
        if (!matchesRawSelection(operation.sourceId, operation.sourceName) ||
          (operation.targetId !== undefined && !matchesRawBoundary(operation.targetId, operation.targetName))) return false;
        continue;
      }
      const source = original.graph.nodes.find((node) => node.id === sourceId);
      if (!source) return false;
      const outgoingCount = original.graph.edges.filter((edge) => edge.from === sourceId).length;
      if (targetId) {
        const connectionCount = original.graph.edges.filter((edge) =>
          edge.from === sourceId && edge.to === targetId,
        ).length;
        if (connectionCount > 1) return false;
        const isExistingConnection = connectionCount === 1;
        if (!isExistingConnection && source.type !== "gateway") return false;
      } else if (source.type === "gateway" || outgoingCount > 1) {
        return false;
      }
      continue;
    }
    if (operation.op === "add_xor_branch") {
      const afterId = resolveNodeId(operation.afterId, operation.afterName);
      const nextId = resolveNodeId(operation.nextId, operation.nextName);
      const isKnownConnection = Boolean(afterId && nextId &&
        boundaryNodeIds.has(afterId) && boundaryNodeIds.has(nextId) &&
        original.graph.edges.filter((edge) => edge.from === afterId && edge.to === nextId).length === 1);
      const canUseLiveSelection = matchesRawSelection(operation.afterId, operation.afterName) &&
        (matchesRawBoundary(operation.nextId, operation.nextName) ||
          Boolean(nextId && boundaryNodeIds.has(nextId)));
      if ((!isKnownConnection && !canUseLiveSelection) ||
        !operation.gatewayName?.trim() ||
        !operation.mainCondition?.trim() ||
        !operation.branchCondition?.trim() ||
        !operation.branchElements?.length ||
        operation.branchElements.length > 8 ||
        operation.branchElements.slice(0, -1).some((element) => element.type === "end")) return false;
      continue;
    }
    if (operation.op === "wrap_parallel") {
      const ids = operation.elementIds?.length
        ? operation.elementIds
        : operation.elementId ? [operation.elementId] : [];
      if (!ids.length || ids.length > 12 || new Set(ids).size !== ids.length ||
        !operation.parallelBranches?.length ||
        operation.parallelBranches.length > 6 ||
        operation.parallelBranches.some((branch) =>
          branch.type !== "userTask" && branch.type !== "serviceTask",
        )) return false;
      const resolvedIds = ids.map((id, index) => resolveNodeId(id, operation.elementNames?.[index]));
      const isEntirelySelected = ids.every((id, index) =>
        (resolvedIds[index] !== undefined && selectedNodeIds.has(resolvedIds[index])) ||
        matchesRawSelection(id, operation.elementNames?.[index]),
      );
      if (!isEntirelySelected) return false;
      for (let index = 0; index < resolvedIds.length - 1; index++) {
        const from = resolvedIds[index];
        const to = resolvedIds[index + 1];
        if (from && to && !original.graph.edges.some((edge) => edge.from === from && edge.to === to)) {
          return false;
        }
      }
      continue;
    }
    return false;
  }
  return true;
}
