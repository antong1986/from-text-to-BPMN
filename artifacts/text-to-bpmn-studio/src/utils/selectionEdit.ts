import type { BpmnGraph, BpmnNode } from '@workspace/api-client-react';
import { extractBpmnXmlModel, mergeRefinementXml } from './bpmnBuilder';
import { LOOP_CLEARANCE, routeFlow, type NodeBounds } from './bpmnRouting.ts';

const DI_NS = 'http://www.omg.org/spec/DD/20100524/DI';

/** Graph returned by the selection-edit API: existing nodes keep their BPMN XML ids, new nodes get fresh ids. */
export type SelectionEditGraph = BpmnGraph;

const BPMN_NS = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const BPMNDI_NS = 'http://www.omg.org/spec/BPMN/20100524/DI';
const DC_NS = 'http://www.omg.org/spec/DD/20100524/DC';

const DEFAULT_SIZE: Record<'event' | 'gateway' | 'task', { width: number; height: number }> = {
  event: { width: 36, height: 36 },
  gateway: { width: 50, height: 50 },
  task: { width: 110, height: 78 },
};

function sizeCategory(type: BpmnNode['type']): keyof typeof DEFAULT_SIZE {
  if (type === 'gateway') return 'gateway';
  if (type === 'start' || type === 'end' || type === 'intermediateEvent') return 'event';
  return 'task';
}

function elementTag(node: BpmnNode, current: Element): string {
  if (node.type === 'gateway') {
    if (node.gatewayType === 'parallel') return 'parallelGateway';
    if (node.gatewayType === 'exclusive') return 'exclusiveGateway';
    return current.localName.endsWith('Gateway') ? current.localName : 'exclusiveGateway';
  }
  if (node.type === 'intermediateEvent') return node.eventType === 'throw' ? 'intermediateThrowEvent' : 'intermediateCatchEvent';
  return { start: 'startEvent', end: 'endEvent', userTask: 'userTask', serviceTask: 'serviceTask' }[node.type];
}

function processElements(process: Element): Element[] {
  return Array.from(process.getElementsByTagName('*')).filter(element => element.namespaceURI === BPMN_NS && element.getAttribute('id'));
}

function diFor(doc: XMLDocument, localName: 'BPMNShape' | 'BPMNEdge', bpmnElement: string): Element | undefined {
  return Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, localName)).find(element => element.getAttribute('bpmnElement') === bpmnElement);
}

function remove(element: Element | undefined | null): void {
  element?.parentNode?.removeChild(element);
}

/**
 * Applies an AI edit limited to selected elements. Removed/retyped elements are patched in place,
 * then new nodes and flows are merged while unchanged shapes and routes keep their geometry.
 */
export function applySelectionEditToXml(xml: string, updated: SelectionEditGraph, selectedIds: readonly string[] = []): { xml: string; graph: BpmnGraph } {
  const baseModel = extractBpmnXmlModel(xml);
  const baseNodeByXmlId = new Map(baseModel.graph.nodes.map(node => [baseModel.nodeXmlIds.get(node.id)!, node]));
  const updatedById = new Map(updated.nodes.map(node => [node.id, node]));

  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('XML диаграммы повреждён.');
  const process = doc.getElementsByTagNameNS(BPMN_NS, 'process')[0];
  if (!process) throw new Error('В XML не найден процесс BPMN.');
  const elementsById = new Map(processElements(process).map(element => [element.getAttribute('id')!, element]));
  // Preserve unrelated geometry, but allow the selected area and its immediate neighbours
  // to move when the refinement layout needs room for inserted or replaced steps.
  const movableXmlIds = new Set(selectedIds.map(id => id.replace(/_label$/, '')));
  const graphIdByXmlId = new Map([...baseModel.nodeXmlIds].map(([graphId, xmlId]) => [xmlId, graphId]));
  const selectedGraphIds = new Set<string>();
  selectedIds.forEach(id => {
    const cleanId = id.replace(/_label$/, '');
    const flowIndex = baseModel.edgeXmlIds.indexOf(cleanId);
    if (flowIndex >= 0) {
      const edge = baseModel.graph.edges[flowIndex];
      selectedGraphIds.add(edge.from);
      selectedGraphIds.add(edge.to);
    } else {
      const graphId = graphIdByXmlId.get(cleanId);
      if (graphId) selectedGraphIds.add(graphId);
    }
  });
  const movableGraphIds = new Set(selectedGraphIds);
  baseModel.graph.edges.forEach(edge => {
    if (selectedGraphIds.has(edge.from) || selectedGraphIds.has(edge.to)) {
      movableGraphIds.add(edge.from);
      movableGraphIds.add(edge.to);
      const fromXmlId = baseModel.nodeXmlIds.get(edge.from);
      const toXmlId = baseModel.nodeXmlIds.get(edge.to);
      if (fromXmlId) movableXmlIds.add(fromXmlId);
      if (toXmlId) movableXmlIds.add(toXmlId);
    }
  });

  // 1. Remove flows that the edit no longer contains (matched by endpoints, one-to-one).
  const remainingUpdatedEdges = updated.edges.filter(edge => baseNodeByXmlId.has(edge.from) && baseNodeByXmlId.has(edge.to));
  const removedFlowIds = new Set<string>();
  baseModel.graph.edges.forEach((edge, index) => {
    const flowId = baseModel.edgeXmlIds[index];
    const from = baseModel.nodeXmlIds.get(edge.from)!, to = baseModel.nodeXmlIds.get(edge.to)!;
    const match = remainingUpdatedEdges.findIndex(candidate => candidate.from === from && candidate.to === to);
    if (match >= 0) { remainingUpdatedEdges.splice(match, 1); return; }
    removedFlowIds.add(flowId);
  });
  removedFlowIds.forEach(flowId => {
    remove(elementsById.get(flowId));
    remove(diFor(doc, 'BPMNEdge', flowId));
  });

  // 2. Remove nodes that the edit deleted.
  const removedNodeIds = new Set([...baseNodeByXmlId.keys()].filter(xmlId => !updatedById.has(xmlId)));
  removedNodeIds.forEach(xmlId => {
    remove(elementsById.get(xmlId));
    remove(diFor(doc, 'BPMNShape', xmlId));
  });
  processElements(process).forEach(element => {
    Array.from(element.children).filter(child =>
      (child.localName === 'incoming' || child.localName === 'outgoing') && removedFlowIds.has(child.textContent?.trim() ?? ''),
    ).forEach(remove);
  });

  const resizedXmlIds = new Set<string>();
  // 3. Change element types in place (keeps id, name, flow references and the shape position).
  baseNodeByXmlId.forEach((base, xmlId) => {
    const next = updatedById.get(xmlId);
    const element = elementsById.get(xmlId);
    if (!next || !element || removedNodeIds.has(xmlId)) return;
    const tag = elementTag(next, element);
    const sameType = next.type === base.type && (next.type !== 'gateway' || !next.gatewayType || next.gatewayType === (base.gatewayType ?? next.gatewayType)) &&
      (next.type !== 'intermediateEvent' || !next.eventType || next.eventType === (base.eventType ?? 'catch'));
    if (sameType || tag === element.localName) return;
    const replacement = doc.createElementNS(BPMN_NS, `${element.prefix ? `${element.prefix}:` : ''}${tag}`);
    Array.from(element.attributes).forEach(attribute => replacement.setAttribute(attribute.name, attribute.value));
    Array.from(element.childNodes).forEach(child => {
      const keep = child.nodeType !== 1 || ['incoming', 'outgoing', 'documentation', 'extensionElements'].includes((child as Element).localName);
      if (keep) replacement.appendChild(child.cloneNode(true));
    });
    element.parentNode?.replaceChild(replacement, element);
    if (sizeCategory(next.type) !== sizeCategory(base.type)) {
      const bounds = diFor(doc, 'BPMNShape', xmlId)?.getElementsByTagNameNS(DC_NS, 'Bounds')[0];
      if (bounds) {
        resizedXmlIds.add(xmlId);
        const size = DEFAULT_SIZE[sizeCategory(next.type)];
        const centerX = Number(bounds.getAttribute('x')) + Number(bounds.getAttribute('width')) / 2;
        const centerY = Number(bounds.getAttribute('y')) + Number(bounds.getAttribute('height')) / 2;
        bounds.setAttribute('x', String(Math.round(centerX - size.width / 2)));
        bounds.setAttribute('y', String(Math.round(centerY - size.height / 2)));
        bounds.setAttribute('width', String(size.width));
        bounds.setAttribute('height', String(size.height));
      }
    }
  });

  const prunedXml = new XMLSerializer().serializeToString(doc);
  const prunedModel = extractBpmnXmlModel(prunedXml);
  const prunedGraphIdByXmlId = new Map([...prunedModel.nodeXmlIds].map(([graphId, xmlId]) => [xmlId, graphId]));

  // 4. Translate the edited graph into the pruned model's ids; new nodes get collision-free ids.
  const newIdByUpdatedId = new Map<string, string>();
  updated.nodes.forEach(node => {
    if (!prunedGraphIdByXmlId.has(node.id)) newIdByUpdatedId.set(node.id, `Activity_ai_${newIdByUpdatedId.size + 1}`);
  });
  const toGraphId = (id: string) => prunedGraphIdByXmlId.get(id) ?? newIdByUpdatedId.get(id);
  const refined: BpmnGraph = {
    nodes: updated.nodes.map(node => ({ ...node, id: toGraphId(node.id)! })),
    edges: updated.edges.flatMap(edge => {
      const from = toGraphId(edge.from), to = toGraphId(edge.to);
      return from && to ? [{ from, to, ...(edge.condition ? { condition: edge.condition } : {}) }] : [];
    }),
  };

  // 5. Place new nodes next to an existing neighbour instead of the generator's global layout.
  const newNodeBounds = new Map<string, NodeBounds>();
  const knownBounds = (id: string) => prunedModel.bounds.get(id) ?? newNodeBounds.get(id);
  let pending = [...newIdByUpdatedId.values()];
  for (let pass = 0; pass < 5 && pending.length; pass += 1) {
    pending = pending.filter(id => {
      const node = refined.nodes.find(item => item.id === id)!;
      const size = DEFAULT_SIZE[sizeCategory(node.type)];
      const predecessor = refined.edges.map(edge => edge.to === id ? knownBounds(edge.from) : undefined).find(Boolean);
      const successor = refined.edges.map(edge => edge.from === id ? knownBounds(edge.to) : undefined).find(Boolean);
      const anchor = predecessor ?? successor;
      if (!anchor) return true;
      const centerY = anchor.y + anchor.height / 2;
      const x = predecessor ? predecessor.x + predecessor.width + 60 : anchor.x - 60 - size.width;
      let candidate: NodeBounds = { x: Math.round(x), y: Math.round(centerY - size.height / 2), ...size };
      const occupied = [
        ...[...prunedModel.bounds].filter(([graphId]) => !movableGraphIds.has(graphId)).map(([, bounds]) => bounds),
        ...newNodeBounds.values(),
      ];
      const overlaps = (box: NodeBounds) => occupied.some(other =>
        box.x < other.x + other.width + 24 && box.x + box.width + 24 > other.x &&
        box.y < other.y + other.height + 24 && box.y + box.height + 24 > other.y);
      for (let attempt = 0; attempt < 20 && overlaps(candidate); attempt += 1) {
        candidate = { ...candidate, y: candidate.y + 120 };
      }
      newNodeBounds.set(id, candidate);
      return false;
    });
  }
  const mergedXml = mergeRefinementXml(prunedXml, prunedModel, refined, new Map([...prunedModel.bounds, ...newNodeBounds]));
  const finalXml = restoreGeometry(prunedXml, mergedXml, newNodeBounds, prunedModel.nodeXmlIds, resizedXmlIds, movableXmlIds);
  const finalDocument = new DOMParser().parseFromString(finalXml, 'application/xml');
  const root = finalDocument.documentElement;
  if (finalDocument.getElementsByTagName('parsererror').length || root.localName !== 'definitions' || root.namespaceURI !== BPMN_NS) {
    throw new Error('ИИ вернул некорректный BPMN XML. Диаграмма сохранена без изменений.');
  }
  return { xml: finalXml, graph: extractBpmnXmlModel(finalXml).graph };
}

function readBounds(shape: Element | undefined): NodeBounds | undefined {
  const bounds = shape?.getElementsByTagNameNS(DC_NS, 'Bounds')[0];
  if (!bounds) return undefined;
  const [x, y, width, height] = ['x', 'y', 'width', 'height'].map(key => Number(bounds.getAttribute(key)));
  return [x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : undefined;
}

function writeBounds(shape: Element, value: NodeBounds): void {
  const bounds = shape.getElementsByTagNameNS(DC_NS, 'Bounds')[0];
  if (!bounds) return;
  (['x', 'y', 'width', 'height'] as const).forEach(key => bounds.setAttribute(key, String(Math.round(value[key]))));
}

/**
 * The generic merge re-lays out the whole diagram. For selection edits every pre-existing shape keeps its
 * original bounds and every untouched flow keeps its original waypoints; only new or rewired flows are routed.
 */
function restoreGeometry(
  originalXml: string,
  mergedXml: string,
  newNodeBounds: ReadonlyMap<string, NodeBounds>,
  originalNodeXmlIds: ReadonlyMap<string, string>,
  resizedXmlIds: ReadonlySet<string>,
  movableXmlIds: ReadonlySet<string>,
): string {
  const original = new DOMParser().parseFromString(originalXml, 'application/xml');
  const doc = new DOMParser().parseFromString(mergedXml, 'application/xml');
  const process = doc.getElementsByTagNameNS(BPMN_NS, 'process')[0];
  const originalShapes = new Map(Array.from(original.getElementsByTagNameNS(BPMNDI_NS, 'BPMNShape')).map(shape => [shape.getAttribute('bpmnElement')!, shape]));
  const originalFlows = new Map(Array.from(original.getElementsByTagNameNS(BPMN_NS, 'sequenceFlow')).map(flow => [flow.getAttribute('id')!, flow]));
  const originalEdges = new Map(Array.from(original.getElementsByTagNameNS(BPMNDI_NS, 'BPMNEdge')).map(edge => [edge.getAttribute('bpmnElement')!, edge]));
  const existingXmlIds = new Set(originalNodeXmlIds.values());

  // When a new node was inserted immediately before an existing neighbour, push that neighbour
  // (and a short downstream chain when needed) to the right instead of dropping the new node
  // onto the old one or displacing unrelated parts of the diagram.
  const adjustedBounds = new Map<string, NodeBounds>();
  const newShapeIds = new Set(Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, 'BPMNShape'))
    .map(shape => shape.getAttribute('bpmnElement')!)
    .filter(id => !existingXmlIds.has(id)));
  const reflowSources = new Set(newShapeIds);
  const sequenceFlows = Array.from(process.getElementsByTagNameNS(BPMN_NS, 'sequenceFlow'));
  for (let pass = 0; pass < 4; pass += 1) {
    let moved = false;
    sequenceFlows.forEach(flow => {
      const source = flow.getAttribute('sourceRef')!;
      const target = flow.getAttribute('targetRef')!;
      if (!reflowSources.has(source) || !movableXmlIds.has(target)) return;
      const sourceBounds = adjustedBounds.get(source) ?? readBounds(diFor(doc, 'BPMNShape', source));
      const targetBounds = adjustedBounds.get(target) ?? readBounds(diFor(doc, 'BPMNShape', target));
      if (!sourceBounds || !targetBounds) return;
      const nextX = Math.max(targetBounds.x, sourceBounds.x + sourceBounds.width + 60);
      if (nextX > targetBounds.x) {
        adjustedBounds.set(target, { ...targetBounds, x: nextX });
        reflowSources.add(target);
        moved = true;
      }
    });
    if (!moved) break;
  }

  const finalBounds = new Map<string, NodeBounds>();
  Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, 'BPMNShape')).forEach(shape => {
    const elementId = shape.getAttribute('bpmnElement')!;
    const before = readBounds(originalShapes.get(elementId));
    const adjusted = adjustedBounds.get(elementId);
    if (adjusted) writeBounds(shape, adjusted);
    else if (before && !movableXmlIds.has(elementId)) writeBounds(shape, before);
    else if (!existingXmlIds.has(elementId)) {
      const graphId = newNodeBounds.has(elementId) ? elementId : [...newNodeBounds.keys()].find(id => elementId.startsWith(`${id}_`));
      const placed = graphId ? newNodeBounds.get(graphId) : undefined;
      if (placed) writeBounds(shape, placed);
    }
    const after = readBounds(shape);
    if (after) finalBounds.set(elementId, after);
  });

  const diagramTop = Math.min(...[...finalBounds.values()].map(bounds => bounds.y));
  let loopLane = 0;
  Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, 'BPMNEdge')).forEach(edge => {
    const flowId = edge.getAttribute('bpmnElement')!;
    const flow = Array.from(process.getElementsByTagNameNS(BPMN_NS, 'sequenceFlow')).find(item => item.getAttribute('id') === flowId);
    if (!flow) return;
    const source = flow.getAttribute('sourceRef')!, target = flow.getAttribute('targetRef')!;
    const before = originalFlows.get(flowId);
    const untouched = before && before.getAttribute('sourceRef') === source && before.getAttribute('targetRef') === target &&
      !resizedXmlIds.has(source) && !resizedXmlIds.has(target) &&
      !movableXmlIds.has(source) && !movableXmlIds.has(target) && originalEdges.has(flowId);
    Array.from(edge.getElementsByTagNameNS(DI_NS, 'waypoint')).forEach(remove);
    const label = edge.getElementsByTagNameNS(BPMNDI_NS, 'BPMNLabel')[0] ?? null;
    if (untouched) {
      Array.from(originalEdges.get(flowId)!.getElementsByTagNameNS(DI_NS, 'waypoint')).forEach(point => edge.insertBefore(doc.importNode(point, true), label));
      return;
    }
    const from = finalBounds.get(source), to = finalBounds.get(target);
    if (!from || !to) return;
    const isReturn = to.x <= from.x;
    const sourceElement = Array.from(process.getElementsByTagName('*')).find(item => item.getAttribute('id') === source);
    const lowerGatewayBranch = Boolean(sourceElement?.localName.endsWith('Gateway')) && to.y + to.height / 2 > from.y + from.height / 2;
    const obstacles = [...finalBounds.entries()].filter(([id]) => id !== source && id !== target).map(([, bounds]) => bounds);
    const loopY = diagramTop - LOOP_CLEARANCE - (isReturn ? loopLane++ : 0) * 28;
    routeFlow(from, to, loopY, lowerGatewayBranch, source === target, { obstacles }).forEach(([x, y]) => {
      const point = doc.createElementNS(DI_NS, 'di:waypoint');
      point.setAttribute('x', String(Math.round(x)));
      point.setAttribute('y', String(Math.round(y)));
      edge.insertBefore(point, label);
    });
  });
  return new XMLSerializer().serializeToString(doc);
}
