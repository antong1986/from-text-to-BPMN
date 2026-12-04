import type {
  BpmnSelectionOperation,
  BpmnSelectionNewElement,
  BpmnSelectionWrapParallelOperation,
} from '@workspace/api-client-react';

type ModelerLike = { get: (service: string) => any };
type DiagramShape = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parent: unknown;
  waypoints?: Array<{ x: number; y: number }>;
  source?: DiagramShape;
  target?: DiagramShape;
  incoming?: DiagramConnection[];
  outgoing?: DiagramConnection[];
  businessObject: {
    id: string;
    name?: string;
    $type: string;
    $instanceOf?: (type: string) => boolean;
  };
};
type DiagramConnection = DiagramShape & {
  waypoints: Array<{ x: number; y: number }>;
  source: DiagramShape;
  target: DiagramShape;
};

const BPMN_TYPE: Record<string, string> = {
  start: 'bpmn:StartEvent',
  end: 'bpmn:EndEvent',
  intermediateEvent: 'bpmn:IntermediateCatchEvent',
  userTask: 'bpmn:UserTask',
  serviceTask: 'bpmn:ServiceTask',
  gateway: 'bpmn:ExclusiveGateway',
};

function normalizeName(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function resolveElement(registry: any, id: string, name?: string): DiagramShape | undefined {
  const direct = registry.get(id) as DiagramShape | undefined;
  if (direct) return direct;
  const elements = registry.getAll() as DiagramShape[];
  const byId = elements.find(element => element.businessObject?.id === id || element.id === id);
  if (byId) return byId;
  const normalizedName = name ? normalizeName(name) : '';
  if (!normalizedName) return undefined;
  const matches = elements.filter(element => normalizeName(element.businessObject?.name ?? '') === normalizedName);
  return matches[0];
}

function isConnection(element: DiagramShape): element is DiagramConnection {
  return Boolean(element.waypoints && element.source && element.target);
}

function flowAttrs(factory: any, condition?: string) {
  const businessObject = factory.create('bpmn:SequenceFlow', condition ? { name: condition } : {});
  return { type: 'bpmn:SequenceFlow', businessObject };
}

function connect(
  modeling: any,
  factory: any,
  source: DiagramShape,
  target: DiagramShape,
  condition?: string,
) {
  const attrs = flowAttrs(factory, condition);
  const connection = modeling.connect(source, target, {
    ...attrs,
    ...(condition !== undefined ? { name: condition } : {}),
  });
  modeling.layoutConnection?.(connection);
  return connection;
}

function bpmnTypeFor(
  operation: Extract<BpmnSelectionOperation, { op: 'update' }>,
  element: DiagramShape,
): string | undefined {
  if (operation.type) {
    if (operation.type === 'gateway') {
      return operation.gatewayType === 'parallel' ? 'bpmn:ParallelGateway' : 'bpmn:ExclusiveGateway';
    }
    if (operation.type === 'intermediateEvent') {
      return operation.eventType === 'throw' ? 'bpmn:IntermediateThrowEvent' : 'bpmn:IntermediateCatchEvent';
    }
    return BPMN_TYPE[operation.type];
  }
  if (operation.gatewayType && element.businessObject.$instanceOf?.('bpmn:Gateway')) {
    return operation.gatewayType === 'parallel' ? 'bpmn:ParallelGateway' : 'bpmn:ExclusiveGateway';
  }
  if (operation.eventType && element.businessObject.$instanceOf?.('bpmn:IntermediateEvent')) {
    return operation.eventType === 'throw' ? 'bpmn:IntermediateThrowEvent' : 'bpmn:IntermediateCatchEvent';
  }
  return undefined;
}

/**
 * Apply AI selection operations directly to the live bpmn-js canvas.
 * Moving BPMN shapes through modeling.moveElements also moves the attached
 * connection dockers, retaining routed waypoints and the existing diagram layout.
 */
export function applyBpmnSelectionOperations(
  modeler: ModelerLike,
  operations: BpmnSelectionOperation[],
): void {
  const modeling = modeler.get('modeling');
  const registry = modeler.get('elementRegistry');
  const factory = modeler.get('bpmnFactory');
  const elementFactory = modeler.get('elementFactory');
  const bpmnReplace = modeler.get('bpmnReplace');

  const requireElement = (id: string, name?: string): DiagramShape => {
    const element = resolveElement(registry, id, name);
    if (!element) throw new Error(`Не найден элемент диаграммы ${id}.`);
    return element;
  };

  const matchingConnection = (
    sourceId: string,
    targetId: string,
    sourceName?: string,
    targetName?: string,
  ): DiagramConnection => {
    const source = requireElement(sourceId, sourceName);
    const target = requireElement(targetId, targetName);
    const matches = registry.getAll().filter((element: DiagramShape): element is DiagramConnection =>
      isConnection(element) &&
      element.source === source &&
      element.target === target,
    );
    if (matches.length !== 1) {
      throw new Error('Не удалось однозначно найти поток между выбранными элементами.');
    }
    return matches[0];
  };

  const protectedXorSources = new Set<DiagramShape>();

  // Check all references before mutating the canvas so stale AI output cannot leave a partial edit.
  for (const operation of operations) {
    if (operation.op === 'update' || operation.op === 'remove') requireElement(operation.id, operation.elementName);
    else if (operation.op === 'insert_between') {
      const connection = matchingConnection(
        operation.sourceId,
        operation.targetId,
        operation.sourceName,
        operation.targetName,
      );
      if (connection.source.parent !== connection.target.parent ||
        connection.source.x >= connection.target.x ||
        connection.target.x - connection.source.x - connection.source.width + 160 < 120) {
        throw new Error('Для вставки блока нужна прямая связь с целевым блоком справа.');
      }
    }
    else if (operation.op === 'append') {
      const source = requireElement(operation.sourceId, operation.sourceName);
      if (operation.targetId) {
        const target = requireElement(operation.targetId, operation.targetName);
        const direct = (source.outgoing ?? []).some(connection =>
          connection.target === target,
        );
        if (!direct && (!source.businessObject.$instanceOf?.('bpmn:Gateway') ||
          source.parent !== target.parent || source.x >= target.x)) {
          throw new Error('Новая ветка должна идти от шлюза к расположенному справа блоку.');
        }
      } else if ((source.outgoing ?? []).filter(isConnection).length > 1) {
        throw new Error('Для новой ветки шлюза укажите целевой блок.');
      }
    } else if (operation.op === 'add_xor_branch') {
      const after = requireElement(operation.afterId, operation.afterName);
      protectedXorSources.add(after);
      const next = requireElement(operation.nextId, operation.nextName);
      if (isConnection(after) || isConnection(next) || after.parent !== next.parent ||
        after.x >= next.x || !operation.mainCondition.trim() || !operation.branchCondition.trim() ||
        operation.branchElements.some((element, index) =>
          element.type === 'end' && index !== operation.branchElements.length - 1,
        )) {
        throw new Error('Проверьте узлы, условия и порядок блоков XOR-развилки.');
      }
      matchingConnection(operation.afterId, operation.nextId, operation.afterName, operation.nextName);
    } else if (operation.op === 'wrap_parallel') {
      if (!operation.parallelBranches.length ||
        operation.parallelBranches.some(branch =>
          branch.type !== 'userTask' && branch.type !== 'serviceTask',
        )) {
        throw new Error('В параллельные ветки добавляйте задачи пользователя или сервиса.');
      }
      resolveParallelGroup(operation);
    }
  }

  const shiftShapesRight = (
    startX: number,
    deltaX = 160,
    excludedIds: Set<string> = new Set(),
  ) => {
    const shapes = registry.getAll().filter((element: DiagramShape) =>
      !isConnection(element) &&
      element.type !== 'label' &&
      !element.id.endsWith('_label') &&
      element.businessObject?.$instanceOf?.('bpmn:FlowNode') &&
      element.x >= startX &&
      !excludedIds.has(element.businessObject.id),
    );
    if (shapes.length) modeling.moveElements(shapes, { x: deltaX, y: 0 });
  };

  const createShape = (
    type: string,
    name: string,
    position: { x: number; y: number },
    parent: unknown,
    gatewayType?: 'exclusive' | 'parallel',
    eventType?: 'catch' | 'throw',
    size?: { width: number; height: number },
  ): DiagramShape => {
    let bpmnType = BPMN_TYPE[type];
    if (type === 'gateway' && gatewayType === 'parallel') bpmnType = 'bpmn:ParallelGateway';
    if (type === 'intermediateEvent' && eventType === 'throw') bpmnType = 'bpmn:IntermediateThrowEvent';
    const businessObject = factory.create(bpmnType, { name });
    const shape = elementFactory.create('shape', { type: bpmnType, businessObject, ...size });
    return modeling.createShape(shape, position, parent) as DiagramShape;
  };

  const newElementSize = (element: BpmnSelectionNewElement) => {
    if (element.type === 'gateway') return { width: 50, height: 50 };
    if (element.type === 'end' || element.type === 'intermediateEvent') return { width: 36, height: 36 };
    return { width: 100, height: element.name.length > 35 ? 100 : 80 };
  };

  const createNewElement = (
    element: BpmnSelectionNewElement,
    position: { x: number; y: number },
    parent: unknown,
  ) => createShape(
    element.type,
    element.name,
    position,
    parent,
    element.gatewayType,
    element.eventType,
    newElementSize(element),
  );

  const shiftExistingShapesBelow = (
    rectangles: Array<{ x: number; y: number; width: number; height: number }>,
    excludedIds: Set<string>,
  ) => {
    const gap = 32;
    for (const rectangle of rectangles) {
      const flowNodes = registry.getAll().filter((element: DiagramShape) =>
        !isConnection(element) &&
        element.type !== 'label' &&
        !element.id.endsWith('_label') &&
        element.businessObject?.$instanceOf?.('bpmn:FlowNode') &&
        !excludedIds.has(element.businessObject.id),
      );
      const blockers = flowNodes.filter((element: DiagramShape) =>
        rectangle.x - gap < element.x + element.width &&
        rectangle.x + rectangle.width + gap > element.x &&
        rectangle.y - gap < element.y + element.height &&
        rectangle.y + rectangle.height + gap > element.y,
      );
      if (!blockers.length) continue;
      const cutoffY = Math.min(...blockers.map((element: DiagramShape) => element.y));
      const deltaY = Math.max(...blockers.map((element: DiagramShape) =>
        rectangle.y + rectangle.height + gap - element.y,
      ));
      const moveDown = flowNodes.filter((element: DiagramShape) =>
        element.y >= cutoffY && !excludedIds.has(element.businessObject.id),
      );
      if (moveDown.length) modeling.moveElements(moveDown, { x: 0, y: deltaY });
    }
  };

  const setOrthogonalWaypoints = (connection: DiagramConnection, points: Array<{ x: number; y: number }>) => {
    const compact = points.filter((point, index) =>
      index === 0 || point.x !== points[index - 1].x || point.y !== points[index - 1].y,
    );
    modeling.updateWaypoints?.(connection, compact);
  };

  const connectGatewayBottom = (
    gateway: DiagramShape,
    target: DiagramShape,
    condition?: string,
  ) => {
    const connection = connect(modeling, factory, gateway, target, condition);
    const start = { x: gateway.x + gateway.width / 2, y: gateway.y + gateway.height };
    const end = { x: target.x + target.width / 2, y: target.y };
    const bendY = Math.max(start.y + 32, (start.y + end.y) / 2);
    setOrthogonalWaypoints(connection, [
      start,
      { x: start.x, y: bendY },
      { x: end.x, y: bendY },
      end,
    ]);
    return connection;
  };

  const connectGatewayTop = (gateway: DiagramShape, target: DiagramShape) => {
    const connection = connect(modeling, factory, gateway, target);
    const start = { x: gateway.x + gateway.width / 2, y: gateway.y };
    const end = { x: target.x, y: target.y + target.height / 2 };
    setOrthogonalWaypoints(connection, [
      start,
      { x: start.x, y: end.y },
      end,
    ]);
    return connection;
  };

  const connectToGatewayTop = (source: DiagramShape, gateway: DiagramShape) => {
    const connection = connect(modeling, factory, source, gateway);
    const start = { x: source.x + source.width, y: source.y + source.height / 2 };
    const end = { x: gateway.x + gateway.width / 2, y: gateway.y };
    setOrthogonalWaypoints(connection, [
      start,
      { x: end.x, y: start.y },
      end,
    ]);
    return connection;
  };

  const connectToGatewayBottom = (source: DiagramShape, gateway: DiagramShape) => {
    const connection = connect(modeling, factory, source, gateway);
    const start = { x: source.x + source.width, y: source.y + source.height / 2 };
    const end = { x: gateway.x + gateway.width / 2, y: gateway.y + gateway.height };
    setOrthogonalWaypoints(connection, [
      start,
      { x: end.x, y: start.y },
      end,
    ]);
    return connection;
  };

  function resolveParallelGroup(operation: BpmnSelectionWrapParallelOperation) {
    const ids = operation.elementIds?.length
      ? operation.elementIds
      : operation.elementId ? [operation.elementId] : [];
    if (!ids.length || new Set(ids).size !== ids.length) {
      throw new Error('Укажите уникальные ID выбранной последовательности для параллельной обёртки.');
    }
    const elements = ids.map((id, index) =>
      requireElement(id, operation.elementNames?.[index]),
    );
    const elementIdSet = new Set(elements.map(element => element.businessObject.id));
    const parent = elements[0].parent;
    if (elements.some(element =>
      isConnection(element) ||
      element.parent !== parent ||
      !element.businessObject.$instanceOf?.('bpmn:FlowNode') ||
      element.businessObject.$instanceOf?.('bpmn:StartEvent') ||
      element.businessObject.$instanceOf?.('bpmn:EndEvent'),
    )) {
      throw new Error('Параллельная обёртка поддерживает выбранные задачи и промежуточные блоки в одном процессе.');
    }
    for (let index = 0; index < elements.length - 1; index++) {
      matchingConnection(
        elements[index].businessObject.id,
        elements[index + 1].businessObject.id,
      );
      if (elements[index].x >= elements[index + 1].x) {
        throw new Error('Выбранные элементы должны идти слева направо.');
      }
    }
    const first = elements[0];
    const last = elements[elements.length - 1];
    const incoming = (first.incoming ?? []).filter(connection =>
      !elementIdSet.has(connection.source.businessObject.id),
    );
    const outgoing = (last.outgoing ?? []).filter(connection =>
      !elementIdSet.has(connection.target.businessObject.id),
    );
    if (incoming.length !== 1 || outgoing.length !== 1 ||
      elements.slice(1).some(element =>
        (element.incoming ?? []).some(connection =>
          !elementIdSet.has(connection.source.businessObject.id),
        ),
      ) ||
      elements.slice(0, -1).some(element =>
        (element.outgoing ?? []).some(connection =>
          !elementIdSet.has(connection.target.businessObject.id),
        ),
      )) {
      throw new Error('Выбранная последовательность должна иметь один вход и один выход.');
    }
    const source = incoming[0].source;
    const target = outgoing[0].target;
    if (source.x >= first.x || last.x >= target.x) {
      throw new Error('Параллельную обёртку можно применить только к линейной ветке слева направо.');
    }
    return { elements, first, last, parent, source, target, incoming: incoming[0], outgoing: outgoing[0] };
  }

  const wrapParallel = (operation: BpmnSelectionWrapParallelOperation) => {
    if (!operation.parallelBranches.length) {
      throw new Error('Для параллельного выполнения укажите хотя бы одну дополнительную ветку.');
    }
    if (operation.parallelBranches.some(branch =>
      branch.type !== 'userTask' && branch.type !== 'serviceTask',
    )) {
      throw new Error('В параллельные ветки добавляйте задачи пользователя или сервиса.');
    }
    const group = resolveParallelGroup(operation);
    const groupIds = new Set(group.elements.map(element => element.businessObject.id));
    shiftShapesRight(group.first.x, 320);
    modeling.moveElements(group.elements, { x: 0, y: -80 });
    shiftShapesRight(group.target.x, 160, groupIds);

    const firstCenterY = group.first.y + group.first.height / 2;
    const branchRects: Array<{ x: number; y: number; width: number; height: number }> = [];
    operation.parallelBranches.forEach((branch, index) => {
      const size = newElementSize(branch);
      const x = (group.first.x + group.last.x + group.last.width - size.width) / 2;
      const y = group.first.y + 160 + index * 120;
      branchRects.push({ x, y, ...size });
    });
    shiftExistingShapesBelow(branchRects, groupIds);

    const splitX = group.first.x - 160;
    const joinX = group.last.x + group.last.width + 80;
    const branchCenterY = branchRects[0].y + branchRects[0].height / 2;
    const splitY = (firstCenterY + branchCenterY) / 2 - 25;
    const split = createShape(
      'gateway',
      '',
      { x: splitX, y: splitY },
      group.parent,
      'parallel',
    );
    const join = createShape(
      'gateway',
      '',
      { x: joinX, y: splitY },
      group.parent,
      'parallel',
    );

    modeling.removeConnection(group.incoming);
    modeling.removeConnection(group.outgoing);
    connect(modeling, factory, group.source, split, group.incoming.businessObject.name);
    connectGatewayTop(split, group.first);
    connectToGatewayTop(group.last, join);
    connect(modeling, factory, join, group.target, group.outgoing.businessObject.name);

    const branches = operation.parallelBranches.map((branch, index) =>
      createNewElement(branch, { x: branchRects[index].x, y: branchRects[index].y }, group.parent),
    );
    branches.forEach(branch => {
      connectGatewayBottom(split, branch);
      connectToGatewayBottom(branch, join);
    });
  };

  const addXorBranch = (operation: Extract<BpmnSelectionOperation, { op: 'add_xor_branch' }>) => {
    const after = requireElement(operation.afterId, operation.afterName);
    const next = requireElement(operation.nextId, operation.nextName);
    if (isConnection(after) || isConnection(next) || after.parent !== next.parent ||
      after.x >= next.x || !operation.branchElements.length) {
      throw new Error('Для XOR-развилки укажите соседние блоки в одной линейной ветке.');
    }
    const oldConnection = matchingConnection(
      operation.afterId,
      operation.nextId,
      operation.afterName,
      operation.nextName,
    );
    const existingCondition = oldConnection.businessObject.name;
    const gatewaySize = { width: 50, height: 50 };
    const gatewayPosition = {
      x: after.x + after.width + 70,
      y: after.y + (after.height - gatewaySize.height) / 2,
    };
    const branchRects: Array<{ x: number; y: number; width: number; height: number }> = [];
    let branchX = 0;
    const branchY = after.y + after.height + 60;
    operation.branchElements.forEach((element, index) => {
      const size = newElementSize(element);
      const x = index === 0
        ? gatewayPosition.x + gatewaySize.width / 2 - size.width / 2
        : branchX + 80;
      branchRects.push({ x, y: branchY, ...size });
      branchX = x + size.width;
    });

    const desiredNextX = gatewayPosition.x + gatewaySize.width + 160;
    shiftShapesRight(next.x, Math.max(0, desiredNextX - next.x));
    shiftExistingShapesBelow(branchRects, new Set([after.businessObject.id]));
    modeling.removeConnection(oldConnection);

    const gateway = createShape(
      'gateway',
      operation.gatewayName,
      gatewayPosition,
      after.parent,
      'exclusive',
    );
    connect(modeling, factory, after, gateway, existingCondition);
    connect(modeling, factory, gateway, next, operation.mainCondition);

    const branchShapes = operation.branchElements.map((element, index) =>
      createNewElement(element, { x: branchRects[index].x, y: branchRects[index].y }, after.parent),
    );
    if (!branchShapes.length) throw new Error('XOR-ветка должна содержать хотя бы один блок.');
    connectGatewayBottom(gateway, branchShapes[0], operation.branchCondition);
    for (let index = 0; index < branchShapes.length - 1; index++) {
      connect(modeling, factory, branchShapes[index], branchShapes[index + 1]);
    }
    const lastBranchElement = operation.branchElements[operation.branchElements.length - 1];
    if (lastBranchElement.type !== 'end') connect(modeling, factory, branchShapes[branchShapes.length - 1], next);
  };

  const insertBetween = (
    sourceId: string,
    targetId: string,
    type: string,
    name: string,
    sourceName?: string,
    targetName?: string,
    condition?: string,
    gatewayType?: 'exclusive' | 'parallel',
    eventType?: 'catch' | 'throw',
  ) => {
    const oldConnection = matchingConnection(sourceId, targetId, sourceName, targetName);
    const source = oldConnection.source;
    const target = oldConnection.target;
    if (source.parent !== target.parent || source.x >= target.x) {
      throw new Error('Для вставки блока нужна прямая связь с целевым блоком справа.');
    }
    const oldCondition = oldConnection.businessObject.name ?? '';
    const shiftStart = target.x;
    shiftShapesRight(shiftStart);
    const left = source.x + source.width;
    const right = target.x;
    if (right - left < 120) {
      throw new Error('Не удалось освободить место для нового блока.');
    }

    modeling.removeConnection(oldConnection);
    const shape = createShape(
      type,
      name,
      { x: (left + right) / 2, y: (source.y + source.height / 2 + target.y + target.height / 2) / 2 },
      source.parent,
      gatewayType,
      eventType,
    );
    connect(modeling, factory, source, shape, condition ?? oldCondition);
    connect(modeling, factory, shape, target);
  };

  const append = (operation: Extract<BpmnSelectionOperation, { op: 'append' }>) => {
    const source = requireElement(operation.sourceId, operation.sourceName);
    if (isConnection(source)) throw new Error('Нельзя добавить блок после потока без указания узла.');
    const outgoing = (source.outgoing ?? []).filter(isConnection);
    if (operation.targetId) {
      const target = requireElement(operation.targetId, operation.targetName);
      const direct = outgoing.find(connection =>
        connection.target === target,
      );
      if (direct) {
        insertBetween(operation.sourceId, operation.targetId, operation.type, operation.name, operation.sourceName, operation.targetName, operation.condition, operation.gatewayType, operation.eventType);
        return;
      }
      if (!source.businessObject.$instanceOf?.('bpmn:Gateway')) {
        throw new Error('Добавить отдельную ветку можно только от шлюза.');
      }
      if (source.parent !== target.parent || source.x >= target.x) {
        throw new Error('Для новой ветки целевой блок должен находиться справа от шлюза.');
      }
      shiftShapesRight(target.x);
      const sourceCenterY = source.y + source.height / 2;
      const targetCenterY = target.y + target.height / 2;
      const newCenterY = Math.abs(sourceCenterY - targetCenterY) < 100
        ? sourceCenterY + 150
        : (sourceCenterY + targetCenterY) / 2;
      const shape = createShape(
        operation.type,
        operation.name,
        { x: (source.x + source.width + target.x) / 2, y: newCenterY },
        source.parent,
        operation.gatewayType,
        operation.eventType,
      );
      connect(modeling, factory, source, shape, operation.condition);
      connect(modeling, factory, shape, target);
      return;
    }
    if (outgoing.length === 1) {
      const target = outgoing[0].target;
      insertBetween(operation.sourceId, target.businessObject.id, operation.type, operation.name, operation.sourceName, target.businessObject.name, operation.condition, operation.gatewayType, operation.eventType);
      return;
    }
    if (outgoing.length > 1) {
      throw new Error('Для новой ветки шлюза укажите целевой блок.');
    }
    if (source.businessObject.$instanceOf?.('bpmn:EndEvent')) {
      throw new Error('Нельзя добавить шаг после конечного события.');
    }
    shiftShapesRight(source.x + source.width + 40);
    const shape = createShape(
      operation.type,
      operation.name,
      { x: source.x + source.width + 100, y: source.y + source.height / 2 },
      source.parent,
      operation.gatewayType,
      operation.eventType,
    );
    connect(modeling, factory, source, shape, operation.condition);
  };

  for (const operation of operations) {
    if (operation.op === 'update') {
      let element = requireElement(operation.id, operation.elementName);
      if (isConnection(element)) {
        const name = operation.condition ?? operation.name;
        if (name !== undefined) modeling.updateProperties(element, { name });
        continue;
      }
      const nextType = bpmnTypeFor(operation, element);
      if (nextType && nextType !== element.businessObject.$type) {
        element = bpmnReplace.replaceElement(element, { type: nextType }) as DiagramShape;
      }
      const properties: Record<string, string> = {};
      if (operation.name !== undefined) properties.name = operation.name;
      if (Object.keys(properties).length) modeling.updateProperties(element, properties);
    } else if (operation.op === 'insert_between') {
      insertBetween(operation.sourceId, operation.targetId, operation.type, operation.name, operation.sourceName, operation.targetName, operation.condition, operation.gatewayType, operation.eventType);
    } else if (operation.op === 'append') {
      append(operation);
    } else if (operation.op === 'add_xor_branch') {
      addXorBranch(operation);
    } else if (operation.op === 'wrap_parallel') {
      wrapParallel(operation);
    } else {
      const element = requireElement(operation.id, operation.elementName);
      if (protectedXorSources.has(element)) continue;
      if (isConnection(element)) {
        modeling.removeConnection(element);
        continue;
      }
      const incoming = [...(element.incoming ?? [])];
      const outgoing = [...(element.outgoing ?? [])];
      const reconnections = incoming.flatMap(inFlow => outgoing.map(outFlow => ({
        source: inFlow.source,
        target: outFlow.target,
        condition: outFlow.businessObject.name || inFlow.businessObject.name || undefined,
      })));
      modeling.removeShape(element);
      reconnections.forEach(({ source, target, condition }) => connect(modeling, factory, source, target, condition));
    }
  }
}
