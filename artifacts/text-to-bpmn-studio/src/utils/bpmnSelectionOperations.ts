import type { BpmnSelectionOperation } from '@workspace/api-client-react';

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

function connect(modeling: any, factory: any, source: DiagramShape, target: DiagramShape, condition?: string) {
  const connection = modeling.connect(source, target, flowAttrs(factory, condition));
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
    else {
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
    }
  }

  const shiftShapesRight = (startX: number, excludedIds: Set<string> = new Set()) => {
    const shapes = registry.getAll().filter((element: DiagramShape) =>
      !isConnection(element) &&
      element.type !== 'label' &&
      !element.id.endsWith('_label') &&
      element.businessObject?.$instanceOf?.('bpmn:FlowNode') &&
      element.x >= startX &&
      !excludedIds.has(element.businessObject.id),
    );
    if (shapes.length) modeling.moveElements(shapes, { x: 160, y: 0 });
  };

  const createShape = (
    type: string,
    name: string,
    position: { x: number; y: number },
    parent: unknown,
    gatewayType?: 'exclusive' | 'parallel',
    eventType?: 'catch' | 'throw',
  ): DiagramShape => {
    let bpmnType = BPMN_TYPE[type];
    if (type === 'gateway' && gatewayType === 'parallel') bpmnType = 'bpmn:ParallelGateway';
    if (type === 'intermediateEvent' && eventType === 'throw') bpmnType = 'bpmn:IntermediateThrowEvent';
    const businessObject = factory.create(bpmnType, { name });
    const shape = elementFactory.create('shape', { type: bpmnType, businessObject });
    return modeling.createShape(shape, position, parent) as DiagramShape;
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
    } else {
      const element = requireElement(operation.id, operation.elementName);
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
