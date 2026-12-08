import { BpmnModdle } from "bpmn-moddle";

const moddle = new BpmnModdle();

export type BpmnSourceLanguage = "en" | "ru";

export function detectBpmnSourceLanguage(text: string): BpmnSourceLanguage {
  const cyrillicCount = [...text.matchAll(/\p{Script=Cyrillic}/gu)].length;
  const latinCount = [...text.matchAll(/\p{Script=Latin}/gu)].length;
  return cyrillicCount > latinCount ? "ru" : "en";
}

export function buildBpmnSourceLanguageInstruction(language: BpmnSourceLanguage): string {
  return language === "en"
    ? "ЯЗЫКОВОЙ РЕЖИМ: ENGLISH. Исходное описание на английском. Все видимые текстовые подписи BPMN должны быть на английском: названия pool/participant, lanes, событий, задач и шлюзов, а также подписи и условия потоков. Не оставляй русские подписи. Сохраняй смысл и структуру процесса; переводи только текстовые подписи."
    : "ЯЗЫКОВОЙ РЕЖИМ: РУССКИЙ. Исходное описание на русском. Все видимые текстовые подписи BPMN должны быть на русском: названия pool/participant, lanes, событий, задач и шлюзов, а также подписи и условия потоков. Не оставляй английские подписи. Сохраняй смысл и структуру процесса; переводи только текстовые подписи.";
}

function labelUsesWrongLanguage(label: string, language: BpmnSourceLanguage): boolean {
  const letters = [...label].filter((character) => /\p{L}/u.test(character));
  if (letters.length < 4) return false;
  const wrongScriptCount = letters.filter((character) =>
    language === "en"
      ? /\p{Script=Cyrillic}/u.test(character)
      : /\p{Script=Latin}/u.test(character),
  ).length;
  return wrongScriptCount / letters.length >= 0.5;
}

export function hasBpmnLabelsInWrongLanguage(
  labels: string[],
  language: BpmnSourceLanguage,
): boolean {
  return labels.some((label) => labelUsesWrongLanguage(label, language));
}

export function cleanAssistantXml(value: string): string {
  let cleaned = value
    .trim()
    .replace(/^```(?:xml)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  // Model responses sometimes add an intro, XML declaration, or trailing note.
  // Keep only the BPMN definitions document when its root tag is present.
  const rootMatch = /<(?:[A-Za-z_][\w.-]*:)?definitions\b/i.exec(cleaned);
  if (rootMatch) {
    cleaned = cleaned.slice(rootMatch.index);
    const closingMatch = /<\/(?:[A-Za-z_][\w.-]*:)?definitions\s*>/i.exec(cleaned);
    if (closingMatch) {
      cleaned = cleaned.slice(0, closingMatch.index + closingMatch[0].length);
    }
  } else {
    cleaned = cleaned.replace(
      /^(?:вот\s+(?:(?:ваш|твой)\s+)?(?:корректный\s+)?|here(?:'s| is)\s+)?(?:bpmn\s*)?xml(?:[-\s]+код)?\s*:\s*/i,
      "",
    );
  }

  return cleaned.trim();
}

type MutableBpmnElement = {
  $type?: string;
  id?: string;
  name?: string;
  [key: string]: unknown;
};

function readableBpmnIdLabel(id: string | undefined, language: BpmnSourceLanguage): string | null {
  if (!id) return null;
  const label = id
    .replace(/^(?:startEvent|endEvent|intermediate(?:Catch|Throw)?Event|start|end|userTask|serviceTask|manualTask|scriptTask|businessRuleTask|task|exclusiveGateway|parallelGateway|inclusiveGateway|complexGateway|gateway|activity|node)[_-]?/i, "")
    .replace(/([\p{Ll}\d])([\p{Lu}])/gu, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!label || /^(?:\d+|node\s+\d+|activity\s+\d+)$/i.test(label)) return null;
  return labelUsesWrongLanguage(label, language) ? null : label;
}

function fallbackFlowNodeLabel(
  type: string,
  index: number,
  language: BpmnSourceLanguage,
): string {
  const suffix = ` ${index}`;
  if (type === "bpmn:StartEvent") return language === "ru" ? `Начало${index > 1 ? suffix : ""}` : `Start${index > 1 ? suffix : ""}`;
  if (type === "bpmn:EndEvent") return language === "ru" ? `Завершение${index > 1 ? suffix : ""}` : `End${index > 1 ? suffix : ""}`;
  if (type.includes("Gateway")) return language === "ru" ? `Условие${suffix}` : `Decision${suffix}`;
  if (type.endsWith("Event")) return language === "ru" ? `Промежуточное событие${suffix}` : `Intermediate event${suffix}`;
  if (type.endsWith("Task")) {
    if (type === "bpmn:UserTask" || type === "bpmn:ManualTask") {
      return language === "ru" ? `Действие пользователя${suffix}` : `User action${suffix}`;
    }
    if (type === "bpmn:ServiceTask" || type === "bpmn:ScriptTask" || type === "bpmn:BusinessRuleTask") {
      return language === "ru" ? `Автоматическое действие${suffix}` : `Automated action${suffix}`;
    }
    return language === "ru" ? `Действие${suffix}` : `Task${suffix}`;
  }
  if (type === "bpmn:SubProcess") return language === "ru" ? `Подпроцесс${suffix}` : `Subprocess${suffix}`;
  return language === "ru" ? `Элемент процесса${suffix}` : `Process step${suffix}`;
}

function wrapBpmnLaneName(name: string): string {
  if (name.includes("\n")) return name;
  const normalized = name.trim().replace(/\s+/g, " ");
  if (Array.from(normalized).length <= 22) return name;
  const words = normalized.split(" ");
  if (words.length < 2) return name;

  let bestSplit = 1;
  let bestDifference = Number.POSITIVE_INFINITY;
  for (let index = 1; index < words.length; index += 1) {
    const firstLine = words.slice(0, index).join(" ");
    const secondLine = words.slice(index).join(" ");
    const difference = Math.abs(Array.from(firstLine).length - Array.from(secondLine).length);
    if (difference < bestDifference) {
      bestSplit = index;
      bestDifference = difference;
    }
  }
  return `${words.slice(0, bestSplit).join(" ")}\n${words.slice(bestSplit).join(" ")}`;
}

/**
 * Give unnamed BPMN shapes a visible semantic label before validation/rendering.
 * bpmn-js saveSVG already exports names from the BPMN model; this prevents a
 * missing `name` attribute from becoming a blank task or gateway in that SVG.
 */
export async function ensureBpmnElementLabels(
  xml: string,
  language: BpmnSourceLanguage,
): Promise<string> {
  const cleaned = cleanAssistantXml(xml);
  let rootElement: Awaited<ReturnType<typeof moddle.fromXML>>["rootElement"];
  try {
    ({ rootElement } = await moddle.fromXML(cleaned));
  } catch {
    return cleaned;
  }

  const rootWithProcesses = rootElement as unknown as {
    rootElements?: Array<{
      $type?: string;
      flowElements?: Array<{
        $type?: string;
        id?: string;
        sourceRef?: { id?: string };
        targetRef?: { id?: string };
      }>;
    }>;
  };
  const incomingByNodeId = new Map<string, number>();
  const outgoingByNodeId = new Map<string, number>();
  for (const process of (rootWithProcesses.rootElements ?? [])
    .filter((element) => element.$type === "bpmn:Process")) {
    for (const flow of process.flowElements ?? []) {
      if (flow.$type !== "bpmn:SequenceFlow") continue;
      const sourceId = flow.sourceRef?.id;
      const targetId = flow.targetRef?.id;
      if (sourceId) outgoingByNodeId.set(sourceId, (outgoingByNodeId.get(sourceId) ?? 0) + 1);
      if (targetId) incomingByNodeId.set(targetId, (incomingByNodeId.get(targetId) ?? 0) + 1);
    }
  }
  const mergingGatewayIds = new Set(
    (rootWithProcesses.rootElements ?? [])
      .filter((element) => element.$type === "bpmn:Process")
      .flatMap((process) => process.flowElements ?? [])
      .filter((element) =>
        typeof element.$type === "string" &&
        element.$type.endsWith("Gateway") &&
        (incomingByNodeId.get(element.id ?? "") ?? 0) > 1 &&
        (outgoingByNodeId.get(element.id ?? "") ?? 0) <= 1 &&
        typeof element.id === "string",
      )
      .map((element) => element.id as string),
  );

  const visited = new WeakSet<object>();
  const typeCounts = new Map<string, number>();
  let changed = false;
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    const element = value as MutableBpmnElement;
    const type = element.$type ?? "";
    if (type === "bpmn:Participant" || type === "bpmn:Lane") {
      if (!element.name?.trim()) {
        if (type === "bpmn:Participant") {
          element.name = language === "ru" ? "Бизнес-процесс" : "Business process";
        } else {
          const laneIndex = (typeCounts.get(type) ?? 0) + 1;
          typeCounts.set(type, laneIndex);
          element.name = language === "ru" ? `Дорожка ${laneIndex}` : `Lane ${laneIndex}`;
        }
        changed = true;
      }
      if (element.name) {
        const wrappedName = wrapBpmnLaneName(element.name);
        if (wrappedName !== element.name) {
          element.name = wrappedName;
          changed = true;
        }
      }
    } else if (type.endsWith("Gateway") && element.id && mergingGatewayIds.has(element.id)) {
      if (element.name !== undefined) {
        delete element.name;
        changed = true;
      }
    } else if (
      /^bpmn:.*(?:Event|Task|Gateway|SubProcess)$/.test(type) &&
      !element.name?.trim()
    ) {
      const index = (typeCounts.get(type) ?? 0) + 1;
      typeCounts.set(type, index);
      element.name = readableBpmnIdLabel(element.id, language) ??
        fallbackFlowNodeLabel(type, index, language);
      changed = true;
    }

    for (const [key, child] of Object.entries(element)) {
      if (key.startsWith("$")) continue;
      if (Array.isArray(child)) child.forEach(visit);
      else visit(child);
    }
  };
  visit(rootElement);
  if (!changed) return cleaned;

  const mutableModdle = moddle as unknown as {
    toXML(element: unknown, options: { format: boolean }): Promise<{ xml: string }>;
  };
  try {
    return cleanAssistantXml((await mutableModdle.toXML(rootElement, { format: true })).xml);
  } catch {
    return cleaned;
  }
}

const straightMainAxisTaskTypes = new Set(["bpmn:UserTask", "bpmn:ServiceTask"]);

type ShapeBounds = { x: number; y: number; width: number; height: number };
type BpmnPoint = { x: number; y: number };

const gatewayIdentifierPattern = /(?:exclusive|parallel|inclusive)?gateway/i;
const straightMainAxisNodeIdPattern =
  /^(?:task|serviceTask|userTask|gateway|exclusiveGateway|parallelGateway|inclusiveGateway)(?:_|$)/i;

function isGatewayNode(type: string | undefined, id: string | undefined): boolean {
  return gatewayIdentifierPattern.test(type ?? "") ||
    gatewayIdentifierPattern.test(id ?? "");
}

function isStraightMainAxisNodeType(
  type: string | undefined,
  id: string | undefined,
): boolean {
  return Boolean(
    (type && straightMainAxisTaskTypes.has(type)) ||
      isGatewayNode(type, id) ||
      straightMainAxisNodeIdPattern.test(id ?? ""),
  );
}

function segmentIntersectsBounds(
  start: BpmnPoint,
  end: BpmnPoint,
  bounds: ShapeBounds,
): boolean {
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  return start.y === end.y
    ? start.y >= bounds.y &&
        start.y <= bottom &&
        Math.max(start.x, end.x) >= bounds.x &&
        Math.min(start.x, end.x) <= right
    : start.x >= bounds.x &&
        start.x <= right &&
        Math.max(start.y, end.y) >= bounds.y &&
        Math.min(start.y, end.y) <= bottom;
}

const BPMN_LANE_VERTICAL_PADDING = 40;
const BPMN_LANE_MIN_HEIGHT = 150;
const BPMN_LANE_BRANCH_MIN_HEIGHT = 220;
const BPMN_POOL_LEFT = 160;
const BPMN_POOL_HEADER_WIDTH = 36;
const BPMN_LANE_HEADER_WIDTH = 44;
const BPMN_LANE_RIGHT_PADDING = 120;
const BPMN_COLUMN_GAP = 140;
const BPMN_TASK_WIDTH = 130;
const BPMN_TASK_HEIGHT = 80;

type MutableShape = MutableBpmnElement & {
  bpmnElement?: { id?: string };
  bounds?: ShapeBounds;
};

type MutableEdge = MutableBpmnElement & {
  bpmnElement?: { id?: string; name?: string };
  waypoint?: BpmnPoint[];
  label?: MutableBpmnElement & { bounds?: ShapeBounds };
};

function compressOrthogonalPoints(points: BpmnPoint[]): BpmnPoint[] {
  const compact = points.filter((point, index) =>
    index === 0 || point.x !== points[index - 1].x || point.y !== points[index - 1].y,
  );
  for (let index = compact.length - 2; index > 0; index -= 1) {
    const previous = compact[index - 1];
    const current = compact[index];
    const next = compact[index + 1];
    if (
      (previous.x === current.x && current.x === next.x) ||
      (previous.y === current.y && current.y === next.y)
    ) {
      compact.splice(index, 1);
    }
  }
  return compact;
}

function routeIsClear(points: BpmnPoint[], obstacles: ShapeBounds[]): boolean {
  return points.slice(1).every((point, index) =>
    !obstacles.some((bounds) =>
      segmentIntersectsBounds(points[index], point, bounds),
    ),
  );
}

function routeBetweenShapes(
  source: ShapeBounds,
  target: ShapeBounds,
  obstacles: ShapeBounds[],
  options: { laneBounds?: ShapeBounds } = {},
): BpmnPoint[] {
  const sourceCenterY = source.y + source.height / 2;
  const targetCenterY = target.y + target.height / 2;
  const forward = source.x + source.width <= target.x;
  const start = {
    x: forward ? source.x + source.width : source.x,
    y: sourceCenterY,
  };
  const end = {
    x: forward ? target.x - 2 : target.x + target.width + 2,
    y: targetCenterY,
  };
  const unrelated = obstacles.filter((bounds) => bounds !== source && bounds !== target);

  if (forward && sourceCenterY === targetCenterY && routeIsClear([start, end], unrelated)) {
    return [start, end];
  }

  if (forward && sourceCenterY === targetCenterY && end.x - start.x > 40) {
    for (const corridorY of [sourceCenterY + 45, sourceCenterY - 45]) {
      const laneBounds = options.laneBounds;
      if (
        laneBounds &&
        (corridorY <= laneBounds.y + 15 ||
          corridorY >= laneBounds.y + laneBounds.height - 15)
      ) {
        continue;
      }
      const route = compressOrthogonalPoints([
        start,
        { x: start.x, y: corridorY },
        { x: end.x, y: corridorY },
        end,
      ]);
      if (route.length >= 2 && routeIsClear(route, unrelated)) return route;
    }
  }

  if (forward) {
    const gap = end.x - start.x;
    for (let offset = 20; offset < gap - 20; offset += 20) {
      const corridorX = start.x + offset;
      const route = compressOrthogonalPoints([
        start,
        { x: corridorX, y: sourceCenterY },
        { x: corridorX, y: targetCenterY },
        end,
      ]);
      if (route.length >= 2 && routeIsClear(route, unrelated)) return route;
    }
  } else {
    const minX = Math.min(source.x, target.x);
    for (let offset = 20; offset <= 120; offset += 20) {
      const corridorX = minX - offset;
      const route = compressOrthogonalPoints([
        start,
        { x: corridorX, y: sourceCenterY },
        { x: corridorX, y: targetCenterY },
        end,
      ]);
      if (route.length >= 2 && routeIsClear(route, unrelated)) return route;
    }
  }

  const maxBottom = Math.max(
    ...obstacles.map((bounds) => bounds.y + bounds.height),
    source.y + source.height,
    target.y + target.height,
  );
  const direction = forward ? 1 : -1;
  const outerX1 = start.x + direction * 20;
  const outerX2 = end.x - direction * 20;
  for (const corridorY of [maxBottom + 30]) {
    const route = compressOrthogonalPoints([
      start,
      { x: outerX1, y: sourceCenterY },
      { x: outerX1, y: corridorY },
      { x: outerX2, y: corridorY },
      { x: outerX2, y: targetCenterY },
      end,
    ]);
    if (route.length >= 2 && routeIsClear(route, unrelated)) return route;
  }

  return compressOrthogonalPoints([
    start,
    { x: outerX1, y: sourceCenterY },
    { x: outerX1, y: targetCenterY },
    end,
  ]);
}

function getBpmnEdgeLabelBounds(label: string, points: BpmnPoint[]): ShapeBounds {
  const width = Math.max(36, Math.min(220, label.trim().length * 7));
  const horizontalSegments = points.slice(1).flatMap((point, index) => {
    const previous = points[index];
    return previous.y === point.y
      ? [{ start: previous, end: point, length: Math.abs(point.x - previous.x) }]
      : [];
  }).sort((left, right) => right.length - left.length);
  const horizontal = horizontalSegments[0];
  if (horizontal) {
    return {
      x: (horizontal.start.x + horizontal.end.x) / 2 - width / 2,
      y: horizontal.start.y - 18,
      width,
      height: 16,
    };
  }

  const verticalSegments = points.slice(1).flatMap((point, index) => {
    const previous = points[index];
    return previous.x === point.x
      ? [{ start: previous, end: point, length: Math.abs(point.y - previous.y) }]
      : [];
  }).sort((left, right) => right.length - left.length);
  const vertical = verticalSegments[0];
  return vertical
    ? {
        x: vertical.start.x + 8,
        y: (vertical.start.y + vertical.end.y) / 2 - 8,
        width,
        height: 16,
      }
    : { x: 0, y: 0, width, height: 16 };
}

export function stripBpmnDiagramSection(xml: string): {
  xml: string;
  removed: boolean;
  truncated: boolean;
} {
  const diagramStart = /<(?:[A-Za-z_][\w.-]*:)?BPMNDiagram\b/i.exec(xml);
  if (!diagramStart) return { xml, removed: false, truncated: false };

  const tail = xml.slice(diagramStart.index);
  const rootClosingTag = /<\/(?:[A-Za-z_][\w.-]*:)?definitions\s*>/i.exec(tail);
  const logicalXml = xml.slice(0, diagramStart.index).trimEnd();
  const closingTag = rootClosingTag?.[0] ?? "</bpmn:definitions>";
  return {
    xml: `${logicalXml}\n${closingTag}`,
    removed: true,
    truncated: !rootClosingTag,
  };
}

/**
 * Rebuild BPMN DI from the validated process structure. The model never needs
 * to spend output tokens on coordinates, and this also repairs a response that
 * was truncated after its process but inside BPMNDiagram.
 */
export async function buildBpmnDiagramFromStructure(xml: string): Promise<string> {
  let rootElement: Awaited<ReturnType<typeof moddle.fromXML>>["rootElement"];
  try {
    ({ rootElement } = await moddle.fromXML(xml));
  } catch {
    return xml;
  }

  type LaneData = MutableBpmnElement & {
    flowNodeRef?: Array<{ id?: string } | string>;
  };
  type ProcessData = MutableBpmnElement & {
    flowElements?: MutableBpmnElement[];
    laneSets?: Array<{ lanes?: LaneData[] }>;
  };
  type RootData = MutableBpmnElement & {
    rootElements?: MutableBpmnElement[];
    diagrams?: Array<MutableBpmnElement & { plane?: MutableBpmnElement }>;
  };
  type FlowData = MutableBpmnElement & {
    sourceRef?: { id?: string };
    targetRef?: { id?: string };
    name?: string;
  };

  const root = rootElement as unknown as RootData;
  const processes = (root.rootElements ?? [])
    .filter((element) => element.$type === "bpmn:Process") as ProcessData[];
  if (!processes.length) return xml;

  const mutableModdle = moddle as unknown as {
    create(type: string, properties: Record<string, unknown>): unknown;
    toXML(element: unknown, options: { format: boolean }): Promise<{ xml: string }>;
  };
  const processLayouts = processes.flatMap((process) => {
    const flowElements = process.flowElements ?? [];
    const nodes = flowElements.filter(
      (element) => element.$type !== "bpmn:SequenceFlow" && element.id,
    );
    if (!nodes.length) return [];
    const flows = flowElements.filter(
      (element) => element.$type === "bpmn:SequenceFlow",
    ) as FlowData[];
    const lanes = (process.laneSets ?? []).flatMap((laneSet) => laneSet.lanes ?? []);
    const laneByNodeId = new Map<string, number>();
    lanes.forEach((lane, laneIndex) => {
      for (const reference of lane.flowNodeRef ?? []) {
        const id = typeof reference === "string" ? reference : reference.id;
        if (id && !laneByNodeId.has(id)) laneByNodeId.set(id, laneIndex);
      }
    });

    const nodesById = new Map(nodes.map((node) => [node.id as string, node]));
    const inDegree = new Map([...nodesById.keys()].map((id) => [id, 0]));
    const nextById = new Map<string, string[]>();
    const previousById = new Map<string, string[]>();
    for (const flow of flows) {
      const from = flow.sourceRef?.id;
      const to = flow.targetRef?.id;
      if (!from || !to || !nodesById.has(from) || !nodesById.has(to)) continue;
      nextById.set(from, [...(nextById.get(from) ?? []), to]);
      previousById.set(to, [...(previousById.get(to) ?? []), from]);
      inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
    }

    const orderedNodes: MutableBpmnElement[] = [];
    const queue = nodes
      .filter((node) => node.id && inDegree.get(node.id) === 0)
      .map((node) => node.id as string);
    const visited = new Set<string>();
    while (queue.length) {
      const id = queue.shift();
      if (!id || visited.has(id)) continue;
      visited.add(id);
      const node = nodesById.get(id);
      if (node) orderedNodes.push(node);
      for (const nextId of nextById.get(id) ?? []) {
        const degree = (inDegree.get(nextId) ?? 0) - 1;
        inDegree.set(nextId, degree);
        if (degree === 0) queue.push(nextId);
      }
    }
    for (const node of nodes) {
      if (node.id && !visited.has(node.id)) orderedNodes.push(node);
    }

    const laneCount = Math.max(lanes.length, 1);
    const branchLaneIndexes = new Set<number>();
    for (const node of nodes) {
      if (!node.id || !isGatewayNode(node.$type, node.id)) continue;
      if ((nextById.get(node.id)?.length ?? 0) > 1 ||
        (previousById.get(node.id)?.length ?? 0) > 1) {
        branchLaneIndexes.add(laneByNodeId.get(node.id) ?? 0);
      }
    }
    return [{
      process,
      nodes,
      flows,
      lanes,
      laneByNodeId,
      nextById,
      previousById,
      orderedNodes,
      laneCount,
      branchLaneIndexes,
      laneBaseYs: [] as number[],
      laneHeights: [] as number[],
    }];
  });
  if (!processLayouts.length) return xml;

  const rootIds = new Set(
    (root.rootElements ?? []).flatMap((element) => [
      element.id,
      ...((element as ProcessData).flowElements ?? []).map((flowElement) => flowElement.id),
      ...((element as ProcessData).laneSets ?? []).flatMap((laneSet) =>
        laneSet.lanes?.map((lane) => lane.id) ?? [],
      ),
      ...((element as MutableBpmnElement & {
        participants?: Array<{ id?: string }>;
      }).participants ?? []).map((participant) => participant.id),
    ]).filter((id): id is string => Boolean(id)),
  );
  const nextId = (base: string): string => {
    let id = base;
    let suffix = 2;
    while (rootIds.has(id)) {
      id = `${base}_${suffix}`;
      suffix += 1;
    }
    rootIds.add(id);
    return id;
  };

  const collaboration = (root.rootElements ?? []).find(
    (element) => element.$type === "bpmn:Collaboration",
  );
  const diagramId = nextId("BPMNDiagram_Generated");
  const planeId = nextId("BPMNPlane_Generated");
  const planeElements: unknown[] = [];
  const nodeShapes = new Map<string, ShapeBounds>();
  let poolTop = 40;
  for (const layout of processLayouts) {
    const {
      nodes,
      flows,
      laneByNodeId,
      orderedNodes,
      laneCount,
      branchLaneIndexes,
      laneBaseYs,
      laneHeights,
    } = layout;
    for (let laneIndex = 0; laneIndex < laneCount; laneIndex += 1) {
      laneBaseYs[laneIndex] = poolTop;
      laneHeights[laneIndex] = branchLaneIndexes.has(laneIndex)
        ? BPMN_LANE_BRANCH_MIN_HEIGHT
        : BPMN_LANE_MIN_HEIGHT;
      poolTop += laneHeights[laneIndex];
    }

    let cursorX = BPMN_POOL_LEFT +
      BPMN_POOL_HEADER_WIDTH +
      BPMN_LANE_HEADER_WIDTH +
      80;
    for (const node of orderedNodes) {
      const id = node.id as string;
      const type = node.$type ?? "";
      const width = type.includes("Gateway")
        ? 50
        : type === "bpmn:SubProcess"
          ? 150
          : type.endsWith("Task")
            ? BPMN_TASK_WIDTH
            : 36;
      const height = type.includes("Gateway")
        ? 50
        : type === "bpmn:SubProcess"
          ? 100
          : type.endsWith("Task")
            ? BPMN_TASK_HEIGHT
            : 36;
      const laneIndex = laneByNodeId.get(id) ?? 0;
      const bounds = {
        x: cursorX,
        y: laneBaseYs[laneIndex] + (laneHeights[laneIndex] - height) / 2,
        width,
        height,
      };
      cursorX += width + BPMN_COLUMN_GAP;
      const shape = mutableModdle.create("bpmndi:BPMNShape", {
        id: nextId(`Shape_${id}`),
        bpmnElement: node,
        bounds: mutableModdle.create("dc:Bounds", bounds),
      }) as MutableShape;
      planeElements.push(shape);
      nodeShapes.set(id, bounds);
    }

    const obstacles = nodes
      .map((node) => node.id ? nodeShapes.get(node.id) : undefined)
      .filter((bounds): bounds is ShapeBounds => Boolean(bounds));
    for (const flow of flows) {
      if (!flow.id) continue;
      const sourceId = flow.sourceRef?.id;
      const targetId = flow.targetRef?.id;
      const source = sourceId ? nodeShapes.get(sourceId) : undefined;
      const target = targetId ? nodeShapes.get(targetId) : undefined;
      const sourceLane = sourceId ? laneByNodeId.get(sourceId) ?? 0 : 0;
      const targetLane = targetId ? laneByNodeId.get(targetId) ?? 0 : 0;
      const sameLane = sourceLane === targetLane;
      const laneBounds = sameLane
        ? {
            x: BPMN_POOL_LEFT,
            y: laneBaseYs[sourceLane],
            width: Math.max(cursorX, BPMN_POOL_LEFT) - BPMN_POOL_LEFT,
            height: laneHeights[sourceLane],
          }
        : undefined;
      const waypoints = source && target
        ? routeBetweenShapes(source, target, obstacles, { laneBounds })
        : [];
      const labelBounds = flow.name?.trim()
        ? getBpmnEdgeLabelBounds(flow.name, waypoints)
        : undefined;
      const edge = mutableModdle.create("bpmndi:BPMNEdge", {
        id: nextId(`Edge_${flow.id}`),
        bpmnElement: flow,
        waypoint: waypoints.map((point) => mutableModdle.create("dc:Point", point)),
        ...(labelBounds
          ? {
              label: mutableModdle.create("bpmndi:BPMNLabel", {
                bounds: mutableModdle.create("dc:Bounds", labelBounds),
              }),
            }
          : {}),
      });
      planeElements.push(edge);
    }
  }

  const plane = mutableModdle.create("bpmndi:BPMNPlane", {
    id: planeId,
    bpmnElement: collaboration ?? process,
    planeElement: planeElements,
  });
  const diagram = mutableModdle.create("bpmndi:BPMNDiagram", {
    id: diagramId,
    plane,
  });
  root.diagrams = [diagram as MutableBpmnElement & { plane?: MutableBpmnElement }];

  try {
    return cleanAssistantXml((await mutableModdle.toXML(rootElement, { format: true })).xml);
  } catch {
    return xml;
  }
}

/**
 * Fit horizontal lane and participant shapes around their flow nodes. Branch
 * rows determine each lane's height; subsequent lanes and their node shapes
 * move down together when a lane needs more room.
 */
export async function normalizeBpmnLaneAndPoolBounds(xml: string): Promise<string> {
  let rootElement: Awaited<ReturnType<typeof moddle.fromXML>>["rootElement"];
  try {
    ({ rootElement } = await moddle.fromXML(xml));
  } catch {
    return xml;
  }

  type LaneData = MutableBpmnElement & {
    flowNodeRef?: Array<{ id?: string } | string>;
  };
  type ProcessData = MutableBpmnElement & {
    flowElements?: MutableBpmnElement[];
    laneSets?: Array<{ lanes?: LaneData[] }>;
  };
  type ParticipantData = MutableBpmnElement & {
    processRef?: { id?: string };
  };
  type CollaborationData = MutableBpmnElement & {
    participants?: ParticipantData[];
  };
  type PlaneData = MutableBpmnElement & {
    bpmnElement?: { id?: string };
    planeElement?: MutableBpmnElement[];
  };
  type DiagramData = MutableBpmnElement & {
    plane?: PlaneData;
  };
  type RootData = MutableBpmnElement & {
    rootElements?: MutableBpmnElement[];
    diagrams?: DiagramData[];
  };

  const root = rootElement as unknown as RootData;
  const processes = (root.rootElements ?? [])
    .filter((element) => element.$type === "bpmn:Process") as ProcessData[];
  const collaborations = (root.rootElements ?? [])
    .filter((element) => element.$type === "bpmn:Collaboration") as CollaborationData[];
  const diagram = (root.diagrams ?? []).find(
    (element) => element.$type === "bpmndi:BPMNDiagram",
  );
  const plane = diagram?.plane;
  const planeElements = plane?.planeElement;
  if (!plane || !planeElements?.length) return xml;

  const mutableModdle = moddle as unknown as {
    create(type: string, properties: Record<string, unknown>): unknown;
    toXML(element: unknown, options: { format: boolean }): Promise<{ xml: string }>;
  };
  const shapeByElementId = new Map<string, MutableShape>();
  const existingDiIds = new Set<string>();
  for (const element of planeElements) {
    if (typeof element.id === "string") existingDiIds.add(element.id);
    if (element.$type !== "bpmndi:BPMNShape") continue;
    const shape = element as MutableShape;
    if (shape.bpmnElement?.id) shapeByElementId.set(shape.bpmnElement.id, shape);
  }

  const edgeByFlowId = new Map<string, MutableEdge>();
  for (const element of planeElements) {
    if (element.$type !== "bpmndi:BPMNEdge") continue;
    const edge = element as MutableEdge;
    if (edge.bpmnElement?.id) edgeByFlowId.set(edge.bpmnElement.id, edge);
  }

  const setShapeBounds = (
    element: MutableBpmnElement,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void => {
    const id = element.id;
    if (!id) return;
    let shape = shapeByElementId.get(id);
    if (!shape) {
      let diId = `BPMNShape_${id}`;
      let suffix = 2;
      while (existingDiIds.has(diId)) {
        diId = `BPMNShape_${id}_${suffix}`;
        suffix += 1;
      }
      existingDiIds.add(diId);
      shape = mutableModdle.create("bpmndi:BPMNShape", {
        id: diId,
        bpmnElement: element,
      }) as MutableShape;
      planeElements.push(shape);
      shapeByElementId.set(id, shape);
    }
    const current = shape.bounds;
    if (
      current?.x === x &&
      current.y === y &&
      current.width === width &&
      current.height === height
    ) {
      return;
    }
    shape.bounds = mutableModdle.create("dc:Bounds", { x, y, width, height }) as ShapeBounds;
    changed = true;
  };

  let changed = false;
  const movedNodeIds = new Map<string, number>();
  let documentBottom = 0;
  const allNodeBounds = processes.flatMap((process) =>
    (process.flowElements ?? [])
      .filter((element) => element.$type !== "bpmn:SequenceFlow" && element.id)
      .map((node) => node.id ? shapeByElementId.get(node.id)?.bounds : undefined)
      .filter((bounds): bounds is ShapeBounds =>
        Boolean(bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)),
      ),
  );
  const commonRight = Math.max(
    BPMN_POOL_LEFT,
    ...allNodeBounds.map((bounds) => bounds.x + bounds.width),
  ) + BPMN_LANE_RIGHT_PADDING;

  for (const process of processes) {
    const lanes = (process.laneSets ?? []).flatMap((laneSet) => laneSet.lanes ?? []);
    if (!lanes.length) continue;
    const processNodes = (process.flowElements ?? []).filter(
      (element) => element.$type !== "bpmn:SequenceFlow" && element.id,
    );
    const processNodeIds = new Set(processNodes.map((node) => node.id as string));
    const processBounds = processNodes
      .map((node) => node.id ? shapeByElementId.get(node.id)?.bounds : undefined)
      .filter((bounds): bounds is ShapeBounds =>
        Boolean(bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)),
      );
    if (!processBounds.length) continue;

    const globalLeft = BPMN_POOL_LEFT;
    let laneCursorY = Math.max(documentBottom, Math.min(...processBounds.map((bounds) => bounds.y)) - BPMN_LANE_VERTICAL_PADDING);
    let firstLaneY = laneCursorY;
    const assignedNodeIds = new Set<string>();
    const laneByNodeId = new Map<string, LaneData>();
    const incomingCountByNodeId = new Map<string, number>();
    const outgoingCountByNodeId = new Map<string, number>();
    for (const flow of (process.flowElements ?? []).filter(
      (element) => element.$type === "bpmn:SequenceFlow",
    )) {
      const flowData = flow as MutableBpmnElement & {
        sourceRef?: { id?: string };
        targetRef?: { id?: string };
      };
      if (flowData.sourceRef?.id) {
        outgoingCountByNodeId.set(
          flowData.sourceRef.id,
          (outgoingCountByNodeId.get(flowData.sourceRef.id) ?? 0) + 1,
        );
      }
      if (flowData.targetRef?.id) {
        incomingCountByNodeId.set(
          flowData.targetRef.id,
          (incomingCountByNodeId.get(flowData.targetRef.id) ?? 0) + 1,
        );
      }
    }

    for (const lane of lanes) {
      const nodeIds = (lane.flowNodeRef ?? [])
        .map((reference) => typeof reference === "string" ? reference : reference.id)
        .filter((id): id is string => Boolean(id && processNodeIds.has(id) && !assignedNodeIds.has(id)));
      nodeIds.forEach((id) => assignedNodeIds.add(id));
      nodeIds.forEach((id) => laneByNodeId.set(id, lane));
      const laneBounds = nodeIds
        .map((id) => shapeByElementId.get(id)?.bounds)
        .filter((bounds): bounds is ShapeBounds =>
          Boolean(bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)),
        );
      const currentMinY = laneBounds.length
        ? Math.min(...laneBounds.map((bounds) => bounds.y))
        : laneCursorY + BPMN_LANE_VERTICAL_PADDING;
      const currentMaxBottom = laneBounds.length
        ? Math.max(...laneBounds.map((bounds) => bounds.y + bounds.height))
        : currentMinY + BPMN_LANE_MIN_HEIGHT - BPMN_LANE_VERTICAL_PADDING * 2;
      const laneTop = laneCursorY;
      const deltaY = laneTop + BPMN_LANE_VERTICAL_PADDING - currentMinY;

      if (deltaY !== 0) {
        for (const id of nodeIds) {
          const shape = shapeByElementId.get(id);
          if (!shape?.bounds) continue;
          shape.bounds.y += deltaY;
          movedNodeIds.set(id, (movedNodeIds.get(id) ?? 0) + deltaY);
          changed = true;
        }
      }

      const maxBottom = currentMaxBottom + deltaY;
      const hasVerticalBranch = nodeIds.some((id) => {
        const node = processNodes.find((element) => element.id === id);
        return isGatewayNode(node?.$type, id) &&
          ((incomingCountByNodeId.get(id) ?? 0) > 1 ||
            (outgoingCountByNodeId.get(id) ?? 0) > 1);
      });
      const laneHeight = Math.max(
        BPMN_LANE_MIN_HEIGHT,
        hasVerticalBranch ? BPMN_LANE_BRANCH_MIN_HEIGHT : BPMN_LANE_MIN_HEIGHT,
        maxBottom - (currentMinY + deltaY) + BPMN_LANE_VERTICAL_PADDING * 2,
      );
      setShapeBounds(
        lane,
        globalLeft + BPMN_POOL_HEADER_WIDTH,
        laneTop,
        commonRight - (globalLeft + BPMN_POOL_HEADER_WIDTH),
        laneHeight,
      );
      laneCursorY = laneTop + laneHeight;
    }

    let collaboration = collaborations.find((entry) =>
      entry.participants?.some((participant) => participant.processRef?.id === process.id),
    ) ?? collaborations[0];
    if (!collaboration) {
      const ids = new Set((root.rootElements ?? []).map((element) => element.id).filter(Boolean));
      let collaborationId = "Collaboration_Generated";
      let suffix = 2;
      while (ids.has(collaborationId)) {
        collaborationId = `Collaboration_Generated_${suffix}`;
        suffix += 1;
      }
      collaboration = mutableModdle.create("bpmn:Collaboration", {
        id: collaborationId,
        participants: [],
      }) as CollaborationData;
      root.rootElements ??= [];
      root.rootElements.push(collaboration);
      collaborations.push(collaboration);
      changed = true;
    }
    let participant = collaboration.participants?.find(
      (entry) => entry.processRef?.id === process.id,
    );
    if (!participant) {
      const ids = new Set((root.rootElements ?? []).flatMap((element) => [
        element.id,
        ...((element as CollaborationData).participants ?? []).map((entry) => entry.id),
      ]).filter(Boolean));
      let participantId = `Participant_${process.id ?? "Generated"}`;
      let suffix = 2;
      while (ids.has(participantId)) {
        participantId = `Participant_${process.id ?? "Generated"}_${suffix}`;
        suffix += 1;
      }
      participant = mutableModdle.create("bpmn:Participant", {
        id: participantId,
        name: process.name ?? "",
        processRef: process,
      }) as ParticipantData;
      collaboration.participants ??= [];
      collaboration.participants.push(participant);
      changed = true;
    }
    if (plane.bpmnElement?.id !== collaboration.id) {
      plane.bpmnElement = collaboration;
      changed = true;
    }
    setShapeBounds(
      participant,
      globalLeft,
      firstLaneY,
      commonRight - globalLeft,
      laneCursorY - firstLaneY,
    );
    documentBottom = Math.max(documentBottom, laneCursorY);

    const obstacleBounds = processNodes
      .map((node) => node.id ? shapeByElementId.get(node.id)?.bounds : undefined)
      .filter((bounds): bounds is ShapeBounds => Boolean(bounds));
    const flows = (process.flowElements ?? []).filter(
      (element) => element.$type === "bpmn:SequenceFlow",
    ) as Array<MutableBpmnElement & {
      sourceRef?: { id?: string };
      targetRef?: { id?: string };
    }>;
    for (const flow of flows) {
      const flowId = flow.id;
      const sourceId = flow.sourceRef?.id;
      const targetId = flow.targetRef?.id;
      const edge = flowId ? edgeByFlowId.get(flowId) : undefined;
      const sourceBounds = sourceId ? shapeByElementId.get(sourceId)?.bounds : undefined;
      const targetBounds = targetId ? shapeByElementId.get(targetId)?.bounds : undefined;
      if (!edge || !sourceBounds || !targetBounds) continue;
      const sourceShift = sourceId ? movedNodeIds.get(sourceId) ?? 0 : 0;
      const targetShift = targetId ? movedNodeIds.get(targetId) ?? 0 : 0;
      if (sourceShift === targetShift) {
        if (sourceShift !== 0 && edge.waypoint?.length) {
          edge.waypoint = edge.waypoint.map((point) =>
            mutableModdle.create("dc:Point", { x: point.x, y: point.y + sourceShift }) as BpmnPoint,
          );
          changed = true;
        }
        continue;
      }
      const sourceLane = sourceId ? laneByNodeId.get(sourceId) : undefined;
      const targetLane = targetId ? laneByNodeId.get(targetId) : undefined;
      const laneBounds = sourceLane && sourceLane === targetLane
        ? shapeByElementId.get(sourceLane.id ?? "")?.bounds
        : undefined;
      const points = routeBetweenShapes(sourceBounds, targetBounds, obstacleBounds, {
        laneBounds,
      });
      edge.waypoint = points.map((point) =>
        mutableModdle.create("dc:Point", point) as BpmnPoint,
      );
      changed = true;
    }
  }

  if (!changed) return xml;
  try {
    const serializedXml = (await mutableModdle.toXML(rootElement, { format: true })).xml;
    return cleanAssistantXml(serializedXml);
  } catch {
    return xml;
  }
}

export async function positionBpmnEdgeLabels(xml: string): Promise<string> {
  let rootElement: Awaited<ReturnType<typeof moddle.fromXML>>["rootElement"];
  try {
    ({ rootElement } = await moddle.fromXML(xml));
  } catch {
    return xml;
  }

  const diagram = rootElement.diagrams?.find(
    (element) => element.$type === "bpmndi:BPMNDiagram",
  );
  const edges = diagram?.plane?.planeElement?.filter(
    (element) => element.$type === "bpmndi:BPMNEdge",
  ) as MutableEdge[] | undefined;
  if (!edges?.length) return xml;

  const mutableModdle = moddle as unknown as {
    create(type: string, properties: Record<string, unknown>): unknown;
    toXML(element: unknown, options: { format: boolean }): Promise<{ xml: string }>;
  };
  let changed = false;
  for (const edge of edges) {
    const name = edge.bpmnElement?.name?.trim();
    if (!name || !edge.waypoint?.length) continue;
    const bounds = getBpmnEdgeLabelBounds(name, edge.waypoint);
    if (
      edge.label?.bounds?.x === bounds.x &&
      edge.label.bounds.y === bounds.y &&
      edge.label.bounds.width === bounds.width &&
      edge.label.bounds.height === bounds.height
    ) {
      continue;
    }
    const labelElement = edge.label ??
      mutableModdle.create("bpmndi:BPMNLabel", {}) as NonNullable<MutableEdge["label"]>;
    edge.label = labelElement;
    labelElement.bounds = mutableModdle.create("dc:Bounds", bounds) as ShapeBounds;
    changed = true;
  }
  if (!changed) return xml;
  try {
    return cleanAssistantXml((await mutableModdle.toXML(rootElement, { format: true })).xml);
  } catch {
    return xml;
  }
}

/**
 * Replace model-authored routes for unobstructed, same-row Task/Gateway flows
 * with a direct boundary-to-boundary segment. If another shape blocks that
 * line, route around it on a clear orthogonal lane before strict validation.
 */
export async function correctStraightMainAxisWaypoints(xml: string): Promise<string> {
  let rootElement: Awaited<ReturnType<typeof moddle.fromXML>>["rootElement"];
  try {
    ({ rootElement } = await moddle.fromXML(xml));
  } catch {
    // Preserve malformed XML so validateBpmnXml can return the precise parse
    // error instead of hiding it behind this best-effort geometry correction.
    return xml;
  }

  const process = rootElement.rootElements?.find(
    (element) => element.$type === "bpmn:Process",
  );
  const diagram = rootElement.diagrams?.find(
    (element) => element.$type === "bpmndi:BPMNDiagram",
  );
  const planeElements = diagram?.plane?.planeElement ?? [];
  if (!process || planeElements.length === 0) return xml;

  const flowElements = process.flowElements ?? [];
  const nodesById = new Map(
    flowElements
      .filter((element) => element.$type !== "bpmn:SequenceFlow" && element.id)
      .map((element) => [element.id as string, element] as const),
  );
  const laneIdByNodeId = new Map<string, string>();
  for (const lane of (process as MutableBpmnElement & {
    laneSets?: Array<{
      lanes?: Array<MutableBpmnElement & {
        flowNodeRef?: Array<{ id?: string } | string>;
      }>;
    }>;
  }).laneSets?.flatMap((laneSet) => laneSet.lanes ?? []) ?? []) {
    for (const reference of lane.flowNodeRef ?? []) {
      const id = typeof reference === "string" ? reference : reference.id;
      if (id && lane.id && !laneIdByNodeId.has(id)) laneIdByNodeId.set(id, lane.id);
    }
  }
  const boundsByNodeId = new Map<string, ShapeBounds>();
  const boundsByShapeElementId = new Map<string, ShapeBounds>();
  let changed = false;
  for (const shape of planeElements.filter(
    (element) => element.$type === "bpmndi:BPMNShape",
  )) {
    const shapeData = shape as unknown as {
      bpmnElement?: { id?: string };
      bounds?: { x?: number; y?: number; width?: number; height?: number };
    };
    const nodeId = shapeData.bpmnElement?.id;
    const bounds = shapeData.bounds;
    if (!nodeId || !bounds ||
      !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) {
      continue;
    }

    const serializedBounds = {
      x: bounds.x!,
      y: bounds.y!,
      width: Number.isFinite(bounds.width) && bounds.width! > 0 ? bounds.width! : 0,
      height: Number.isFinite(bounds.height) && bounds.height! > 0 ? bounds.height! : 0,
    };
    boundsByShapeElementId.set(nodeId, serializedBounds);
    if (!nodesById.has(nodeId)) continue;

    const isGateway = isGatewayNode(nodesById.get(nodeId)?.$type, nodeId);
    const width = Number.isFinite(bounds.width) && bounds.width! > 0
      ? bounds.width!
      : isGateway
        ? 50
        : undefined;
    const height = Number.isFinite(bounds.height) && bounds.height! > 0
      ? bounds.height!
      : isGateway
        ? 50
        : undefined;
    if (width === undefined || height === undefined) continue;
    if (bounds.width !== width || bounds.height !== height) {
      bounds.width = width;
      bounds.height = height;
      changed = true;
    }
    boundsByNodeId.set(nodeId, {
      x: bounds.x!,
      y: bounds.y!,
      width,
      height,
    });
  }

  const edgesByFlowId = new Map<string, {
    bpmnElement?: { id?: string };
    waypoint?: Array<{ x: number; y: number }>;
  }>();
  for (const element of planeElements.filter(
    (item) => item.$type === "bpmndi:BPMNEdge",
  )) {
    const edge = element as unknown as {
      bpmnElement?: { id?: string };
      waypoint?: Array<{ x: number; y: number }>;
    };
    if (edge.bpmnElement?.id) {
      edgesByFlowId.set(edge.bpmnElement.id, edge);
    }
  }

  for (const flow of flowElements.filter(
    (element) => element.$type === "bpmn:SequenceFlow",
  )) {
    const sourceId = flow.sourceRef?.id;
    const targetId = flow.targetRef?.id;
    const source = sourceId ? nodesById.get(sourceId) : undefined;
    const target = targetId ? nodesById.get(targetId) : undefined;
    const sourceType = source?.$type;
    const targetType = target?.$type;
    if (
      !source ||
      !target ||
      !sourceType ||
      !targetType ||
      !isStraightMainAxisNodeType(sourceType, sourceId) ||
      !isStraightMainAxisNodeType(targetType, targetId)
    ) {
      continue;
    }

    const sourceBounds = sourceId ? boundsByNodeId.get(sourceId) : undefined;
    const targetBounds = targetId ? boundsByNodeId.get(targetId) : undefined;
    const flowId = flow.id;
    const edge = flowId ? edgesByFlowId.get(flowId) : undefined;
    if (!sourceBounds || !targetBounds || !edge) continue;

    const sourceCenterY = sourceBounds.y + sourceBounds.height / 2;
    const targetCenterY = targetBounds.y + targetBounds.height / 2;
    const startX = sourceBounds.x + sourceBounds.width;
    const endX = targetBounds.x;
    const targetPointX = endX - 2;
    if (sourceCenterY !== targetCenterY || startX >= targetPointX) continue;

    const unrelatedShapes = [...boundsByNodeId].filter(([nodeId]) =>
      nodeId !== sourceId && nodeId !== targetId,
    );
    const sourcePoint = { x: startX, y: sourceCenterY };
    const targetPoint = { x: targetPointX, y: targetCenterY };
    const corridorBlocked = unrelatedShapes.some(([, bounds]) =>
      segmentIntersectsBounds(sourcePoint, targetPoint, bounds),
    );

    let nextWaypoints: BpmnPoint[] = [sourcePoint, targetPoint];
    if (corridorBlocked) {
      const sourceLaneId = sourceId ? laneIdByNodeId.get(sourceId) : undefined;
      const targetLaneId = targetId ? laneIdByNodeId.get(targetId) : undefined;
      const laneBounds = sourceLaneId && sourceLaneId === targetLaneId
        ? boundsByShapeElementId.get(sourceLaneId)
        : undefined;
      nextWaypoints = routeBetweenShapes(
        sourceBounds,
        targetBounds,
        [...boundsByNodeId.values()],
        { laneBounds },
      );
    }

    const currentWaypoints = edge.waypoint ?? [];
    if (
      currentWaypoints.length === nextWaypoints.length &&
      currentWaypoints.every(
        (point, index) =>
          point.x === nextWaypoints[index].x &&
          point.y === nextWaypoints[index].y,
      )
    ) {
      continue;
    }

    const mutableModdle = moddle as unknown as {
      create(type: string, properties: { x: number; y: number }): unknown;
    };
    edge.waypoint = nextWaypoints.map((point) =>
      mutableModdle.create("dc:Point", point),
    ) as Array<{ x: number; y: number }>;
    changed = true;
  }

  if (!changed) return xml;
  const mutableModdle = moddle as unknown as {
    toXML(
      element: unknown,
      options: { format: boolean },
    ): Promise<{ xml: string }>;
  };
  try {
    const serializedXml = (await mutableModdle.toXML(rootElement, { format: true })).xml;
    return cleanAssistantXml(serializedXml);
  } catch {
    return xml;
  }
}

export interface BpmnXmlValidationResult {
  valid: boolean;
  reason: string | null;
  warnings?: string[];
}

function invalid(reason: string): BpmnXmlValidationResult {
  return { valid: false, reason };
}

export async function validateBpmnXml(
  xml: string,
  expectedLanguage?: BpmnSourceLanguage,
): Promise<BpmnXmlValidationResult> {
  if (!xml.trim()) {
    return invalid("Ответ модели не содержит XML-код.");
  }
  if (!xml.startsWith("<bpmn:definitions")) {
    return invalid("Отсутствует корневой тег <bpmn:definitions> в начале документа.");
  }
  if (!xml.endsWith("</bpmn:definitions>")) {
    return invalid("Отсутствует закрывающий тег </bpmn:definitions>; XML может быть обрезан.");
  }

  let rootElement: Awaited<ReturnType<typeof moddle.fromXML>>["rootElement"];
  try {
    ({ rootElement } = await moddle.fromXML(xml));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return invalid(`Ошибка парсинга синтаксиса XML: ${detail.slice(0, 300)}`);
  }

  if (rootElement.$type !== "bpmn:Definitions") {
    return invalid(`Неверный корневой элемент: ожидался bpmn:Definitions, получен ${rootElement.$type}.`);
  }

  const process = rootElement.rootElements?.find(
    (element) => element.$type === "bpmn:Process",
  );
  if (!process) {
    return invalid("Не найден блок bpmn:Process.");
  }

  const flowElements = process.flowElements ?? [];
  const flowNodes = flowElements.filter((element) =>
    element.$type !== "bpmn:SequenceFlow",
  );
  const warnings: string[] = [];
  const allowedTaskTypes = new Set(["bpmn:UserTask", "bpmn:ServiceTask"]);
  const unclassifiedTask = flowNodes.find((element) => {
    const type = element.$type;
    return typeof type === "string" &&
      type.endsWith("Task") &&
      !allowedTaskTypes.has(type);
  });
  if (unclassifiedTask) {
    warnings.push(
      `Задача "${unclassifiedTask.id ?? "(без id)"}" имеет тип ${unclassifiedTask.$type}; ожидаются bpmn:UserTask или bpmn:ServiceTask.`,
    );
  }
  if (flowNodes.length === 0) {
    return invalid("В bpmn:Process не найдено ни одного элемента диаграммы.");
  }
  if (flowNodes.length === 1) {
    warnings.push("В bpmn:Process найден только один узел.");
  }

  const nodeIds = new Set(flowNodes.map((element) => element.id).filter(
    (id): id is string => Boolean(id),
  ));
  const processWithLanes = process as unknown as {
    laneSets?: Array<{
      lanes?: Array<{
        id?: string;
        flowNodeRef?: Array<{ id?: string } | string>;
      }>;
    }>;
  };
  const lanes = (processWithLanes.laneSets ?? []).flatMap((laneSet) => laneSet.lanes ?? []);
  if (lanes.length > 0) {
    const laneReferenceCount = new Map<string, number>();
    for (const lane of lanes) {
      for (const reference of lane.flowNodeRef ?? []) {
        const nodeId = typeof reference === "string" ? reference : reference.id;
        if (!nodeId || !nodeIds.has(nodeId)) {
          return invalid(`Lane "${lane.id ?? "(без id)"}" ссылается на отсутствующий flowNode.`);
        }
        laneReferenceCount.set(nodeId, (laneReferenceCount.get(nodeId) ?? 0) + 1);
      }
    }
    const incorrectlyAssignedNode = flowNodes.find((node) =>
      !node.id || laneReferenceCount.get(node.id) !== 1,
    );
    if (incorrectlyAssignedNode) {
      return invalid(
        `Элемент "${incorrectlyAssignedNode.id ?? "(без id)"}" должен входить ровно в одну BPMN lane.`,
      );
    }
  }
  if (!flowNodes.some((element) => element.$type === "bpmn:StartEvent")) {
    warnings.push("Не найдено начальное событие bpmn:StartEvent.");
  }
  if (!flowNodes.some((element) => element.$type === "bpmn:EndEvent")) {
    warnings.push("Не найдено конечное событие bpmn:EndEvent.");
  }

  const sequenceFlows = flowElements.filter(
    (element) => element.$type === "bpmn:SequenceFlow",
  );
  if (sequenceFlows.length === 0) {
    warnings.push("Не найдено ни одного bpmn:SequenceFlow.");
  }
  const unresolvedFlow = sequenceFlows.find((flow) =>
    !flow.sourceRef?.id || !nodeIds.has(flow.sourceRef.id) ||
    !flow.targetRef?.id || !nodeIds.has(flow.targetRef.id),
  );
  if (unresolvedFlow) {
    return invalid(`У bpmn:SequenceFlow "${unresolvedFlow.id ?? "(без id)"}" не разрешается sourceRef или targetRef.`);
  }

  const diagram = rootElement.diagrams?.find(
    (element) => element.$type === "bpmndi:BPMNDiagram",
  );
  if (!diagram) {
    return invalid("Не найден блок BPMNDiagram.");
  }
  const plane = diagram.plane;
  if (!plane) {
    return invalid("Не найден блок BPMNPlane внутри BPMNDiagram.");
  }
  const planeElements = plane.planeElement ?? [];
  const shapedNodeIds = new Set(
    planeElements
      .filter((element) => element.$type === "bpmndi:BPMNShape")
      .map((element) => element.bpmnElement?.id)
      .filter((id): id is string => Boolean(id)),
  );
  const missingShapeId = [...nodeIds].find((id) => !shapedNodeIds.has(id));
  if (missingShapeId) {
    return invalid(`Не найден BPMNShape для элемента процесса "${missingShapeId}".`);
  }

  const edgedFlowIds = new Set(
    planeElements
      .filter((element) => element.$type === "bpmndi:BPMNEdge")
      .map((element) => element.bpmnElement?.id)
      .filter((id): id is string => Boolean(id)),
  );
  const missingEdgeFlow = sequenceFlows.find(
    (flow) => !flow.id || !edgedFlowIds.has(flow.id),
  );
  if (missingEdgeFlow) {
    return invalid(`Не найден BPMNEdge для sequenceFlow "${missingEdgeFlow.id ?? "(без id)"}".`);
  }

  const shapeBoundsByNodeId = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const shape of planeElements.filter((element) => element.$type === "bpmndi:BPMNShape")) {
    const shapeData = shape as unknown as {
      bpmnElement?: { id?: string; $type?: string };
      bounds?: { x: number; y: number; width: number; height: number };
    };
    const nodeId = shapeData.bpmnElement?.id;
    const bounds = shapeData.bounds;
    if (!nodeId) {
      return invalid(`BPMNShape "${shape.id ?? "(без id)"}" не ссылается на элемент процесса.`);
    }
    if (!bounds) {
      warnings.push(`BPMNShape "${nodeId}" не содержит dc:Bounds; координаты схемы требуют проверки.`);
      continue;
    }
    if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
      bounds.width <= 0 || bounds.height <= 0) {
      warnings.push(`BPMNShape "${nodeId}" имеет некорректные dc:Bounds.`);
      continue;
    }
    if (!nodeIds.has(nodeId)) continue;
    shapeBoundsByNodeId.set(nodeId, {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    });
  }

  const edgeByFlowId = new Map(
    planeElements
      .filter((element) => element.$type === "bpmndi:BPMNEdge")
      .map((element) => [element.bpmnElement?.id, element] as const),
  );
  for (const flow of sequenceFlows) {
    const flowId = flow.id ?? "(без id)";
    const edge = edgeByFlowId.get(flow.id) as unknown as
      | { waypoint?: Array<{ x: number; y: number }> }
      | undefined;
    const waypoints = edge?.waypoint ?? [];
    if (waypoints.length < 2) {
      warnings.push(`BPMNEdge для sequenceFlow "${flowId}" содержит меньше двух точек waypoint.`);
      continue;
    }
    const points = waypoints.map((point) => ({ x: point.x, y: point.y }));
    if (points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
      warnings.push(`BPMNEdge для sequenceFlow "${flowId}" содержит нечисловой waypoint.`);
      continue;
    }
    let previousOrientation: "horizontal" | "vertical" | null = null;
    let hasOrthogonalRoute = true;
    for (let index = 0; index < points.length; index++) {
      const point = points[index];
      if (index === 0) continue;
      const previous = points[index - 1];
      const sameX = point.x === previous.x;
      const sameY = point.y === previous.y;
      if (sameX === sameY) {
        warnings.push(sameX
          ? `BPMNEdge для sequenceFlow "${flowId}" содержит нулевой или повторяющийся сегмент.`
          : `BPMNEdge для sequenceFlow "${flowId}" содержит диагональный сегмент.`);
        hasOrthogonalRoute = false;
        continue;
      }
      const orientation = sameY ? "horizontal" : "vertical";
      if (orientation === previousOrientation) {
        warnings.push(`BPMNEdge для sequenceFlow "${flowId}" нарушает чередование горизонтальных и вертикальных сегментов.`);
        hasOrthogonalRoute = false;
      }
      previousOrientation = orientation;
    }
    if (!hasOrthogonalRoute) continue;
    const sourceId = flow.sourceRef?.id;
    const targetId = flow.targetRef?.id;
    for (const [nodeId, bounds] of shapeBoundsByNodeId) {
      if (nodeId === sourceId || nodeId === targetId) continue;
      const right = bounds.x + bounds.width;
      const bottom = bounds.y + bounds.height;
      for (let index = 1; index < points.length; index++) {
        const a = points[index - 1];
        const b = points[index];
        const crosses = a.y === b.y
          ? a.y >= bounds.y && a.y <= bottom &&
            Math.max(a.x, b.x) >= bounds.x && Math.min(a.x, b.x) <= right
          : a.x >= bounds.x && a.x <= right &&
            Math.max(a.y, b.y) >= bounds.y && Math.min(a.y, b.y) <= bottom;
        if (crosses) {
          warnings.push(`BPMNEdge для sequenceFlow "${flowId}" пересекает или касается BPMNShape "${nodeId}".`);
          break;
        }
      }
    }
  }

  const outgoingByNodeId = new Map<string, typeof sequenceFlows>();
  for (const flow of sequenceFlows) {
    const sourceId = flow.sourceRef?.id;
    if (!sourceId) continue;
    outgoingByNodeId.set(sourceId, [...(outgoingByNodeId.get(sourceId) ?? []), flow]);
  }
  for (const gateway of flowNodes.filter((element) =>
    typeof element.$type === "string" && element.$type.endsWith("Gateway"),
  )) {
    const gatewayId = gateway.id;
    const gatewayBounds = gatewayId ? shapeBoundsByNodeId.get(gatewayId) : undefined;
    const forwardTargets = (gatewayId ? outgoingByNodeId.get(gatewayId) ?? [] : [])
      .map((flow) => flow.targetRef?.id)
      .filter((id): id is string => Boolean(id))
      .map((id) => ({ id, bounds: shapeBoundsByNodeId.get(id) }))
      .filter((target): target is { id: string; bounds: { x: number; y: number; width: number; height: number } } =>
        Boolean(gatewayBounds && target.bounds && target.bounds.x > gatewayBounds.x),
      );
    if (!gatewayId || !gatewayBounds || forwardTargets.length < 2) continue;
    for (const target of forwardTargets) {
      const gap = target.bounds.x - (gatewayBounds.x + gatewayBounds.width);
      if (gap < 80) {
        warnings.push(`Ветка из Gateway "${gatewayId}" расположена ближе 80 px к его правой границе.`);
      }
    }
    const orderedTargets = [...forwardTargets].sort((a, b) => a.bounds.y - b.bounds.y);
    for (let index = 1; index < orderedTargets.length; index++) {
      const previous = orderedTargets[index - 1].bounds;
      const current = orderedTargets[index].bounds;
      const verticalGap = Math.abs(
        current.y + current.height / 2 - (previous.y + previous.height / 2),
      );
      if (verticalGap < 120) {
        warnings.push(`Ветки Gateway "${gatewayId}" должны быть разнесены по Y минимум на 120 px.`);
      }
    }
  }

  if (expectedLanguage) {
    const processWithLanes = process as unknown as {
      laneSets?: Array<{ lanes?: Array<{ name?: string }> }>;
    };
    const collaborations = (rootElement.rootElements ?? []).filter(
      (element) => element.$type === "bpmn:Collaboration",
    ) as unknown as Array<{ participants?: Array<{ name?: string }> }>;
    const lanes = (processWithLanes.laneSets ?? []).flatMap((laneSet) => laneSet.lanes ?? []);
    const participants = collaborations.flatMap((collaboration) => collaboration.participants ?? []);
    const labels = [...flowElements, ...lanes, ...participants]
      .map((element) => (element as unknown as { name?: unknown }).name)
      .filter((label): label is string => typeof label === "string" && label.trim().length > 0);

    if (hasBpmnLabelsInWrongLanguage(labels, expectedLanguage)) {
      warnings.push(expectedLanguage === "en"
        ? "В BPMN найдены русские подписи, хотя исходное описание написано на английском."
        : "В BPMN найдены английские подписи, хотя исходное описание написано на русском.");
    }
  }

  return warnings.length
    ? { valid: true, reason: null, warnings }
    : { valid: true, reason: null };
}

export async function isCompleteBpmnXml(xml: string): Promise<boolean> {
  return (await validateBpmnXml(xml)).valid;
}

export function buildBpmnCorrectionPrompt(
  processText: string,
  previousXml: string,
  validationError: string,
): string {
  const xmlContent = previousXml || "(модель не вернула текстовый XML)";
  return `Твой предыдущий XML-код не прошел валидацию из-за ошибки: ${validationError}.
Исправь структуру и верни ИСКЛЮЧИТЕЛЬНО чистый, валидный BPMN 2.0 XML код без лишних слов.

Исходное описание процесса:
${processText}

Первый XML, который нужно исправить:
${xmlContent}`;
}
