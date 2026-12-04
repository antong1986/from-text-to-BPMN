import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBpmnSelectionOperations } from '../src/utils/bpmnSelectionOperations.ts';

const defaultParent = {};

function createNode(id, type, name, x, y, parent = defaultParent) {
  const size = type.includes('Gateway')
    ? { width: 50, height: 50 }
    : type.endsWith('Event')
      ? { width: 36, height: 36 }
      : { width: 100, height: 80 };
  return {
    id,
    type,
    x,
    y,
    ...size,
    parent,
    incoming: [],
    outgoing: [],
    businessObject: {
      id,
      name,
      $type: type,
      $instanceOf: requested => requested === 'bpmn:FlowNode' ||
        (requested === 'bpmn:Gateway' && type.includes('Gateway')) ||
        (requested === 'bpmn:StartEvent' && type === 'bpmn:StartEvent') ||
        (requested === 'bpmn:EndEvent' && type === 'bpmn:EndEvent'),
    },
  };
}

function createFakeModeler(nodes, edges) {
  let sequence = 0;
  const elements = [...nodes];
  const moveCalls = [];
  const waypointCalls = [];
  const removeCalls = [];
  const attach = (source, target, businessObject, type = 'bpmn:SequenceFlow') => {
    const connection = {
      id: businessObject.id ?? `Flow_new_${++sequence}`,
      type,
      source,
      target,
      parent: source.parent,
      waypoints: [
        { x: source.x + source.width, y: source.y + source.height / 2 },
        { x: target.x, y: target.y + target.height / 2 },
      ],
      businessObject: { ...businessObject, $type: type },
    };
    source.outgoing.push(connection);
    target.incoming.push(connection);
    elements.push(connection);
    return connection;
  };
  for (const [sourceId, targetId, name = ''] of edges) {
    const source = nodes.find(node => node.id === sourceId);
    const target = nodes.find(node => node.id === targetId);
    attach(source, target, { id: `Flow_${sourceId}_${targetId}`, name });
  }

  const registry = {
    get: id => elements.find(element => element.id === id),
    getAll: () => elements,
  };
  const factory = {
    create: (type, attributes = {}) => ({
      id: `${type}_${++sequence}`,
      $type: type,
      ...attributes,
    }),
  };
  const elementFactory = {
    create: (_kind, attributes) => {
      const { type, businessObject } = attributes;
      const node = createNode(
        businessObject.id,
        type,
        businessObject.name ?? '',
        0,
        0,
      );
      node.width = attributes.width ?? node.width;
      node.height = attributes.height ?? node.height;
      node.businessObject = businessObject;
      return node;
    },
  };
  const modeling = {
    createShape: (shape, position, parent) => {
      Object.assign(shape, position, { parent });
      elements.push(shape);
      return shape;
    },
    connect: (source, target, attributes) =>
      attach(source, target, attributes.businessObject, attributes.type),
    layoutConnection: () => {},
    updateWaypoints: (connection, waypoints) => {
      connection.waypoints = waypoints;
      waypointCalls.push({ connection, waypoints });
    },
    moveElements: (shapes, delta) => {
      moveCalls.push({ shapes: [...shapes], delta });
      for (const shape of shapes) {
        shape.x += delta.x;
        shape.y += delta.y;
      }
    },
    removeConnection: connection => {
      elements.splice(elements.indexOf(connection), 1);
      connection.source.outgoing = connection.source.outgoing.filter(item => item !== connection);
      connection.target.incoming = connection.target.incoming.filter(item => item !== connection);
    },
    removeShape: shape => {
      removeCalls.push(shape);
      elements.splice(elements.indexOf(shape), 1);
    },
    updateProperties: (element, properties) => Object.assign(element.businessObject, properties),
  };
  const bpmnReplace = { replaceElement: element => element };
  const modeler = {
    get: service => ({
      modeling,
      elementRegistry: registry,
      bpmnFactory: factory,
      elementFactory,
      bpmnReplace,
    })[service],
  };
  return { modeler, elements, moveCalls, waypointCalls, removeCalls };
}

test('selection edit resolves a stale element id by its visible BPMN name', () => {
  const element = {
    id: 'Task_current',
    type: 'bpmn:UserTask',
    x: 100,
    y: 100,
    width: 120,
    height: 80,
    parent: {},
    businessObject: {
      id: 'Task_current',
      name: 'Проверить заказ',
      $type: 'bpmn:UserTask',
      $instanceOf: () => false,
    },
  };
  const updated = [];
  const registry = {
    get: id => id === 'stale-task-id' ? undefined : undefined,
    getAll: () => [element],
  };
  const modeling = {
    updateProperties: (target, properties) => updated.push({ target, properties }),
  };
  const modeler = {
    get: service => ({
      modeling,
      elementRegistry: registry,
      bpmnFactory: {},
      elementFactory: {},
      bpmnReplace: {},
    })[service],
  };

  applyBpmnSelectionOperations(modeler, [{
    op: 'update',
    id: 'stale-task-id',
    elementName: 'Проверить заказ',
    name: 'Проверить заявку',
  }]);

  assert.deepEqual(updated, [{
    target: element,
    properties: { name: 'Проверить заявку' },
  }]);
});

test('XOR branch creates labeled main and lower alternative paths without overlap', () => {
  const nodes = [
    createNode('Task_A', 'bpmn:UserTask', 'Проверить заявку', 0, 100),
    createNode('Task_B', 'bpmn:UserTask', 'Продолжить', 160, 100),
    createNode('Task_C', 'bpmn:EndEvent', 'Готово', 320, 100),
    createNode('Task_lower', 'bpmn:UserTask', 'Нижняя ветка', 140, 240),
  ];
  const fake = createFakeModeler(nodes, [['Task_A', 'Task_B'], ['Task_B', 'Task_C']]);

  applyBpmnSelectionOperations(fake.modeler, [{
    op: 'add_xor_branch',
    afterId: 'Task_A',
    nextId: 'Task_B',
    gatewayName: 'Заявка одобрена?',
    mainCondition: 'Да',
    branchCondition: 'Нет',
    branchElements: [{ type: 'end', name: 'Заявка отклонена' }],
  }]);

  const gateway = fake.elements.find(element => element.businessObject.$type === 'bpmn:ExclusiveGateway');
  const rejection = fake.elements.find(element => element.businessObject.name === 'Заявка отклонена');
  const main = fake.elements.find(element =>
    element.source === gateway && element.target === nodes[1],
  );
  const branch = fake.elements.find(element =>
    element.source === gateway && element.target === rejection,
  );

  assert.equal(main.businessObject.name, 'Да');
  assert.equal(branch.businessObject.name, 'Нет');
  assert.equal(rejection.y, 240);
  assert.equal(gateway.x, nodes[0].x + nodes[0].width + 70);
  assert.equal(gateway.y, nodes[0].y + (nodes[0].height - gateway.height) / 2);
  assert.equal(nodes[1].x - (gateway.x + gateway.width), 160);
  assert.equal(main.waypoints[0].y, main.waypoints[1].y);
  assert.equal(nodes[0].x, 0);
  assert.ok(fake.elements.includes(nodes[0]));
  assert.deepEqual(branch.waypoints[0], {
    x: gateway.x + gateway.width / 2,
    y: gateway.y + gateway.height,
  });
  assert.equal(nodes[1].x, 380);
  assert.ok(fake.moveCalls.some(call => call.delta.x === 220));
  assert.ok(nodes[3].y > 240);
});

test('an XOR branch never removes its afterId source, even if the model asks to remove it', () => {
  const nodes = [
    createNode('Task_A', 'bpmn:UserTask', 'Аудит по ISO', 0, 100),
    createNode('Task_B', 'bpmn:UserTask', 'Продолжить процесс', 160, 100),
  ];
  const fake = createFakeModeler(nodes, [['Task_A', 'Task_B']]);

  applyBpmnSelectionOperations(fake.modeler, [
    { op: 'remove', id: 'Task_A', elementName: 'Аудит по ISO' },
    {
      op: 'add_xor_branch',
      afterId: 'Task_A',
      afterName: 'Аудит по ISO',
      nextId: 'Task_B',
      nextName: 'Продолжить процесс',
      gatewayName: 'Проверка пройдена?',
      mainCondition: 'Да',
      branchCondition: 'Нет',
      branchElements: [{ type: 'end', name: 'Отправить на доработку' }],
    },
  ]);

  const gateway = fake.elements.find(element =>
    element.businessObject.$type === 'bpmn:ExclusiveGateway',
  );
  assert.ok(fake.elements.includes(nodes[0]));
  assert.equal(fake.removeCalls.includes(nodes[0]), false);
  assert.ok(nodes[0].outgoing.some(flow => flow.target === gateway));
});

test('long XOR branch tasks use a taller BPMN shape', () => {
  const nodes = [
    createNode('Task_A', 'bpmn:UserTask', 'Перед проверкой', 0, 100),
    createNode('Task_B', 'bpmn:UserTask', 'Продолжить', 160, 100),
  ];
  const fake = createFakeModeler(nodes, [['Task_A', 'Task_B']]);
  const taskName = 'Передать платеж на ручную проверку офицеру комплаенс';

  applyBpmnSelectionOperations(fake.modeler, [{
    op: 'add_xor_branch',
    afterId: 'Task_A',
    nextId: 'Task_B',
    gatewayName: 'Проверка пройдена?',
    mainCondition: 'Да',
    branchCondition: 'Нет',
    branchElements: [{ type: 'userTask', name: taskName }],
  }]);

  const task = fake.elements.find(element => element.businessObject.name === taskName);
  assert.equal(task.height, 100);
  assert.equal(task.y, 240);
});

test('parallel wrapping moves the old branch up and connects new tasks between AND gateways', () => {
  const nodes = [
    createNode('Task_A', 'bpmn:UserTask', 'До группы', 0, 100),
    createNode('Task_B', 'bpmn:UserTask', 'Существующая работа', 160, 100),
    createNode('Task_C', 'bpmn:EndEvent', 'После группы', 320, 100),
    createNode('Task_lower', 'bpmn:UserTask', 'Нижний блок', 160, 260),
  ];
  const fake = createFakeModeler(nodes, [['Task_A', 'Task_B'], ['Task_B', 'Task_C']]);

  applyBpmnSelectionOperations(fake.modeler, [{
    op: 'wrap_parallel',
    elementId: 'Task_B',
    parallelBranches: [
      { type: 'userTask', name: 'Отправить уведомление' },
      { type: 'serviceTask', name: 'Записать аудит' },
    ],
  }]);

  const gateways = fake.elements.filter(element =>
    element.businessObject.$type === 'bpmn:ParallelGateway',
  );
  const branches = fake.elements.filter(element =>
    ['Отправить уведомление', 'Записать аудит'].includes(element.businessObject.name),
  );

  assert.equal(gateways.length, 2);
  assert.equal(nodes[1].y, 20);
  assert.ok(branches.every(branch => branch.y > nodes[1].y + nodes[1].height));
  assert.ok(branches.every(branch => branch.incoming.some(flow => flow.source === gateways[0])));
  assert.ok(branches.every(branch => branch.outgoing.some(flow => flow.target === gateways[1])));
  assert.ok(fake.moveCalls.some(call => call.delta.y === -80));
  assert.ok(fake.moveCalls.some(call => call.delta.x === 320));
  assert.ok(nodes[3].y > 260);
});
