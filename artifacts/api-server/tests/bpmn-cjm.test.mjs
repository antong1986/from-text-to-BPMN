import test from "node:test";
import assert from "node:assert/strict";
import {
  GenerateCjmBody,
  GenerateCjmResponse,
} from "../../../lib/api-zod/src/generated/api.ts";
import {
  BPMN_CJM_SYSTEM_PROMPT,
  buildBpmnCjmLanguageInstruction,
  buildCompactBpmnCjmContext,
  parseBpmnCjmResponse,
} from "../src/lib/bpmn-cjm.ts";
import { parseBpmnUserFlowContext } from "../src/lib/bpmn-user-flow.ts";

const processXml = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC">
  <bpmn:collaboration id="Collaboration_1">
    <bpmn:participant id="Participant_1" name="Клиент" processRef="Process_1"/>
  </bpmn:collaboration>
  <bpmn:process id="Process_1" name="Оформление заявки">
    <bpmn:laneSet id="LaneSet_1">
      <bpmn:lane id="Lane_1" name="Клиент">
        <bpmn:flowNodeRef>Start_1</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_Submit</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Gateway_Approved</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start_1" name="Начать"/>
    <bpmn:userTask id="Task_Submit" name="Заполнить заявку"/>
    <bpmn:exclusiveGateway id="Gateway_Approved" name="Данные корректны?"/>
    <bpmn:serviceTask id="Task_Store" name="Сохранить заявку"/>
    <bpmn:endEvent id="End_1" name="Завершить"/>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_Submit"/>
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_Submit" targetRef="Gateway_Approved"/>
    <bpmn:sequenceFlow id="Flow_3" name="Да" sourceRef="Gateway_Approved" targetRef="Task_Store"/>
    <bpmn:sequenceFlow id="Flow_4" sourceRef="Task_Store" targetRef="End_1"/>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_1"><bpmndi:BPMNPlane id="Plane_1" bpmnElement="Collaboration_1">
    ${Array.from({ length: 240 }, (_, index) => `<bpmndi:BPMNShape id="Shape_${index}" bpmnElement="Task_Submit"><dc:Bounds x="${index * 1000}" y="${index * 2000}" width="120" height="80"/></bpmndi:BPMNShape>`).join("")}
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

test("CJM request validates BPMN XML and interface language", () => {
  assert.equal(GenerateCjmBody.parse({ xml: processXml, language: "ru" }).language, "ru");
  assert.throws(() => GenerateCjmBody.parse({ xml: processXml }));
});

test("compact CJM context preserves roles and flow logic without BPMN-DI coordinates", async () => {
  const context = await parseBpmnUserFlowContext(processXml);
  const compact = buildCompactBpmnCjmContext(context);
  const serialized = JSON.stringify(compact);

  assert.match(serialized, /Клиент/);
  assert.match(serialized, /Заполнить заявку/);
  assert.match(serialized, /Данные корректны/);
  assert.match(serialized, /"Да"/);
  assert.doesNotMatch(serialized, /BPMNDiagram|BPMNShape|Bounds|waypoint|x="|y="/);
  assert.ok(Buffer.byteLength(serialized) * 5 < Buffer.byteLength(processXml));
});

test("CJM prompt enforces human-only personas and 4–7 grounded stages", () => {
  assert.match(BPMN_CJM_SYSTEM_PROMPT, /no human participants or human tasks/i);
  assert.match(BPMN_CJM_SYSTEM_PROMPT, /exactly 4 to 7 sequential stages/i);
  assert.match(buildBpmnCjmLanguageInstruction("ru"), /Все поля ответа должны быть написаны по-русски/);
  assert.match(buildBpmnCjmLanguageInstruction("en"), /Write every response field in English/);
});

test("CJM parser accepts fenced JSON and preserves braces inside strings", () => {
  const result = parseBpmnCjmResponse(`\`\`\`json
    {"hasHumanPersona":false,"message":"No person; keep {system} automated.","persona":null,"stages":[]}
  \`\`\``);

  assert.deepEqual(result, {
    hasHumanPersona: false,
    message: "No person; keep {system} automated.",
    persona: null,
    stages: [],
  });
  assert.throws(() => parseBpmnCjmResponse("```json\n{bad}\n```"), /invalid CJM JSON/);
});

test("CJM response schema constrains emotional scores and stage counts", () => {
  const response = {
    hasHumanPersona: true,
    message: "Готово",
    persona: { name: "Клиент", summary: "Подаёт заявку", goal: "Получить решение" },
    stages: Array.from({ length: 4 }, (_, index) => ({
      stage: `Этап ${index + 1}`,
      actions: ["Заполнить данные"],
      touchpoints: ["Форма"],
      emotions: { description: "Спокойствие", score: 1, emoji: "🙂" },
      painPoints: ["Неясное поле"],
      opportunities: ["Добавить подсказку"],
    })),
  };

  assert.equal(GenerateCjmResponse.parse(response).stages.length, 4);
  assert.throws(() => GenerateCjmResponse.parse({
    ...response,
    stages: response.stages.map((stage) => ({
      ...stage,
      emotions: { ...stage.emotions, score: 3 },
    })),
  }));
});
