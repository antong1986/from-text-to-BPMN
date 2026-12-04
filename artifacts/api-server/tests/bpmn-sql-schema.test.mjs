import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GenerateSpecBody,
  GenerateSqlSchemaBody,
  GenerateSqlSchemaResponse,
} from '../../../lib/api-zod/src/generated/api.ts';
import { generateBpmnSqlSchema } from '../src/lib/bpmn-sql-schema.ts';
import { parseXmlProcessGraph } from '../src/lib/bpmn-selection.ts';

const collaborationXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:collaboration id="Collaboration_1">
    <bpmn:participant id="Participant_1" name="Operations" processRef="Process_1"/>
  </bpmn:collaboration>
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:laneSet id="LaneSet_1">
      <bpmn:lane id="Lane_1" name="Review">
        <bpmn:flowNodeRef>Start_1</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_1</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_2</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>End_1</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start_1" name="Начало"/>
    <bpmn:userTask id="Task_1" name="Проверить заявку"/>
    <bpmn:serviceTask id="Task_2" name="Отправить уведомление"/>
    <bpmn:endEvent id="End_1" name="Заявка отклонена"/>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1"/>
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="Task_2"/>
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Task_2" targetRef="End_1"/>
  </bpmn:process>
</bpmn:definitions>`;

test('generation schemas accept current BPMN XML bodies', () => {
  assert.equal(GenerateSpecBody.parse({ xml: collaborationXml }).xml, collaborationXml);
  assert.equal(GenerateSqlSchemaBody.parse({
    xml: collaborationXml,
    language: 'ru',
  }).language, 'ru');
});

test('SQL schema generation parses collaboration and lane-set BPMN XML', async () => {
  const { graph } = await parseXmlProcessGraph(collaborationXml);
  const result = generateBpmnSqlSchema(graph, 'ru');
  const response = GenerateSqlSchemaResponse.parse({ sql: result });

  assert.match(response.sql, /Задач: 2 \| Потоков: 3/);
  assert.match(response.sql, /CREATE TABLE IF NOT EXISTS client_notification/);
  assert.match(response.sql, /CREATE TABLE IF NOT EXISTS process_error/);
});

test('SQL schema generation does not need a generation-session record', async () => {
  const { graph } = await parseXmlProcessGraph(collaborationXml);
  assert.match(generateBpmnSqlSchema(graph, 'en'), /CREATE TABLE IF NOT EXISTS task_instance/);
});
