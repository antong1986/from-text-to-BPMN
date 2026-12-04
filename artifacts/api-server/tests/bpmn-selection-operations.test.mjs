import test from 'node:test';
import assert from 'node:assert/strict';
import { EditBpmnSelectionResponse } from '../../../lib/api-zod/src/generated/api.ts';
import {
  buildBpmnSelectionContext,
  parseXmlProcessGraph,
  resolveSelectedElements,
  validateBpmnSelectionOperations,
} from '../src/lib/bpmn-selection.ts';
import { parseBpmnSelectionEdit } from '../src/lib/parse-bpmn-graph.ts';

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="Process_1">
    <bpmn:startEvent id="Start_1" name="Начало"/>
    <bpmn:userTask id="Task_1" name="Подготовить заказ"/>
    <bpmn:userTask id="Task_2" name="Проверить заказ"/>
    <bpmn:serviceTask id="Task_3" name="Сохранить заказ"/>
    <bpmn:endEvent id="End_1" name="Готово"/>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1"/>
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="Task_2"/>
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Task_2" targetRef="Task_3"/>
    <bpmn:sequenceFlow id="Flow_4" sourceRef="Task_3" targetRef="End_1"/>
  </bpmn:process>
</bpmn:definitions>`;

test('selection context contains selected nodes, immediate neighbors, and local flows only', async () => {
  const original = await parseXmlProcessGraph(xml);
  const { matchedIds } = resolveSelectedElements(original, ['Task_2']);
  const context = buildBpmnSelectionContext(original, matchedIds);

  assert.deepEqual(context.selected.map(node => node.id), ['Task_2']);
  assert.deepEqual(context.neighbors.map(node => node.id).sort(), ['Task_1', 'Task_3']);
  assert.ok(context.selected[0].incoming.some(flow => flow.id === 'Flow_2'));
  assert.ok(context.selected[0].outgoing.some(flow => flow.id === 'Flow_3'));
  assert.ok(!context.selected.some(node => node.id === 'Start_1' || node.id === 'End_1'));
});

test('selection operations are limited to the selected node and its boundary', async () => {
  const original = await parseXmlProcessGraph(xml);
  const { matchedIds } = resolveSelectedElements(original, ['Task_2']);

  assert.equal(validateBpmnSelectionOperations([
    { op: 'insert_between', sourceId: 'Task_2', targetId: 'Task_3', type: 'userTask', name: 'Новый шаг' },
  ], original, matchedIds), true);
  assert.equal(validateBpmnSelectionOperations([
    { op: 'update', id: 'Task_1', name: 'Не менять соседа' },
  ], original, matchedIds), false);
  assert.equal(validateBpmnSelectionOperations([
    { op: 'append', sourceId: 'Start_1', type: 'userTask', name: 'Вне области' },
  ], original, matchedIds), false);
});

test('selected flow descriptors resolve by their source and target ids', async () => {
  const original = await parseXmlProcessGraph(xml);
  const selection = resolveSelectedElements(original, ['stale-flow-id'], [{
    id: 'stale-flow-id',
    name: '',
    type: 'bpmn:SequenceFlow',
    sourceId: 'Task_1',
    targetId: 'Task_2',
  }]);

  assert.deepEqual(selection.matchedIds, ['Flow_2']);
  assert.deepEqual(selection.unresolved, []);
});

test('selection operations can resolve stale ids by their exact BPMN names', async () => {
  const original = await parseXmlProcessGraph(xml);
  const { matchedIds } = resolveSelectedElements(original, ['Task_2']);

  assert.equal(validateBpmnSelectionOperations([
    { op: 'update', id: 'stale-task-id', elementName: 'Проверить заказ', name: 'Проверить заявку' },
  ], original, matchedIds), true);
  assert.equal(validateBpmnSelectionOperations([
    {
      op: 'insert_between',
      sourceId: 'stale-source-id',
      sourceName: 'Проверить заказ',
      targetId: 'stale-target-id',
      targetName: 'Сохранить заказ',
      type: 'userTask',
      name: 'Новая проверка',
    },
  ], original, matchedIds), true);
});

test('unmatched live selections authorize only operations tied to the submitted descriptors', async () => {
  const original = await parseXmlProcessGraph(xml);
  const selectedElements = [{
    id: 'live-canvas-id',
    name: 'Ручной шаг',
    type: 'bpmn:UserTask',
  }];

  assert.equal(validateBpmnSelectionOperations([
    { op: 'update', id: 'live-canvas-id', elementName: 'Ручной шаг', name: 'Обновлённый шаг' },
  ], original, [], selectedElements), true);
  assert.equal(validateBpmnSelectionOperations([
    { op: 'update', id: 'unrelated-id', elementName: 'Несвязанный блок', name: 'Изменить' },
  ], original, [], selectedElements), false);
});

test('XOR branch operations target one selected direct connection', async () => {
  const original = await parseXmlProcessGraph(xml);
  const { matchedIds } = resolveSelectedElements(original, ['Task_2']);
  const operation = {
    op: 'add_xor_branch',
    afterId: 'Task_2',
    nextId: 'Task_3',
    gatewayName: 'Заказ одобрен?',
    mainCondition: 'Да',
    branchCondition: 'Нет',
    branchElements: [{ type: 'end', name: 'Заказ отклонён' }],
  };

  assert.equal(validateBpmnSelectionOperations([operation], original, matchedIds), true);
  assert.equal(validateBpmnSelectionOperations([{
    ...operation,
    afterId: 'Start_1',
    nextId: 'Task_1',
  }], original, matchedIds), false);
});

test('parallel wrapping is limited to selected sequential elements and task branches', async () => {
  const original = await parseXmlProcessGraph(xml);
  const { matchedIds } = resolveSelectedElements(original, ['Task_2']);
  const operation = {
    op: 'wrap_parallel',
    elementIds: ['Task_2'],
    elementNames: ['Проверить заказ'],
    parallelBranches: [{ type: 'serviceTask', name: 'Записать аудит' }],
  };

  assert.equal(validateBpmnSelectionOperations([operation], original, matchedIds), true);
  assert.equal(validateBpmnSelectionOperations([{
    ...operation,
    elementIds: ['Task_1'],
  }], original, matchedIds), false);
  assert.equal(validateBpmnSelectionOperations([{
    ...operation,
    parallelBranches: [{ type: 'end', name: 'Завершить' }],
  }], original, matchedIds), false);
});

test('selection model response parses atomic operations rather than a complete graph', () => {
  const parsed = parseBpmnSelectionEdit(JSON.stringify({
    operations: [{ op: 'insert_between', sourceId: 'Task_1', targetId: 'Task_2', type: 'serviceTask', name: 'Записать аудит' }],
    message: 'Добавил запись аудита.',
  }));
  const response = EditBpmnSelectionResponse.parse(parsed);
  assert.equal(response.operations[0].op, 'insert_between');
  assert.equal('graph' in response, false);
});

test('selection response validates the structural XOR and parallel operations', () => {
  const parsed = parseBpmnSelectionEdit(JSON.stringify({
    operations: [
      {
        op: 'add_xor_branch',
        afterId: 'Task_1',
        nextId: 'Task_2',
        gatewayName: 'Заявка одобрена?',
        mainCondition: 'Да',
        branchCondition: 'Нет',
        branchElements: [{ type: 'end', name: 'Отказать' }],
      },
      {
        op: 'wrap_parallel',
        elementId: 'Task_2',
        parallelBranches: [{ type: 'userTask', name: 'Отправить уведомление' }],
      },
    ],
    message: 'Добавил ветвление.',
  }));
  const response = EditBpmnSelectionResponse.parse(parsed);

  assert.equal(response.operations[0].op, 'add_xor_branch');
  assert.equal(response.operations[1].op, 'wrap_parallel');
});

test('selection response accepts elementId aliases from the model', () => {
  const parsed = parseBpmnSelectionEdit(JSON.stringify({
    operations: [{ op: 'update', elementId: 'Task_2', elementName: 'Проверить заказ', name: 'Проверить заявку' }],
    message: 'Переименовал шаг.',
  }));
  const response = EditBpmnSelectionResponse.parse(parsed);

  assert.equal(response.operations[0].id, 'Task_2');
});
