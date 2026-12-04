import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBpmnSelectionOperations } from '../src/utils/bpmnSelectionOperations.ts';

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
