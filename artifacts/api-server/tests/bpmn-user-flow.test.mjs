import test from "node:test";
import assert from "node:assert/strict";
import {
  GenerateUserFlowBody,
  GenerateUserFlowResponse,
} from "../../../lib/api-zod/src/generated/api.ts";
import {
  BPMN_USER_FLOW_SYSTEM_PROMPT,
  buildBpmnUserFlowLanguageInstruction,
  buildCompactBpmnUserFlowPrompt,
  detectUserFlowLanguage,
  parseBpmnUserFlowContext,
  parseBpmnUserFlowResponse,
} from "../src/lib/bpmn-user-flow.ts";

const collaborationXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:collaboration id="Collaboration_1">
    <bpmn:participant id="Participant_1" name="Customer support" processRef="Process_1"/>
    <bpmn:participant id="Participant_2" name="Customer" processRef="Process_2"/>
  </bpmn:collaboration>
  <bpmn:process id="Process_1" name="Support process">
    <bpmn:laneSet id="LaneSet_1">
      <bpmn:lane id="Lane_1" name="Support agent">
        <bpmn:flowNodeRef>Task_User</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_Service</bpmn:flowNodeRef>
      </bpmn:lane>
      <bpmn:lane id="Lane_2" name="Automation">
        <bpmn:flowNodeRef>Task_Background</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:userTask id="Task_User" name="Проверить заявку"/>
    <bpmn:serviceTask id="Task_Service" name="Сохранить заявку"/>
    <bpmn:serviceTask id="Task_Background" name="Отправить уведомление"/>
  </bpmn:process>
  <bpmn:process id="Process_2" name="Customer process">
    <bpmn:userTask id="Task_Customer" name="Confirm details"/>
  </bpmn:process>
</bpmn:definitions>`;

test("User Flow request requires current XML and an interface language", () => {
  assert.equal(GenerateUserFlowBody.parse({
    xml: collaborationXml,
    language: "ru",
  }).language, "ru");
  assert.throws(() => GenerateUserFlowBody.parse({ xml: collaborationXml }));
});

test("BPMN user-flow context keeps only lanes and pools that contain User Tasks", async () => {
  const context = await parseBpmnUserFlowContext(collaborationXml);
  assert.equal(context.userTaskCount, 2);
  assert.equal(context.processes[0].pool, "Customer support");
  assert.deepEqual(context.processes[0].roles, [{
    name: "Support agent",
    userTaskIds: ["Task_User"],
  }]);
  assert.deepEqual(context.processes[1].roles, [{
    name: "Customer",
    userTaskIds: ["Task_Customer"],
  }]);
  assert.equal(context.processes[0].nodes.some(node => node.type === "serviceTask"), true);
});

test("User Flow prompt drops BPMN diagram coordinates and is over five times smaller", async () => {
  const xmlWithDiagram = collaborationXml
    .replace(
      'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"',
      'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"',
    )
    .replace("</bpmn:definitions>", `
      <bpmndi:BPMNDiagram id="Diagram_1">
        <bpmndi:BPMNPlane id="Plane_1" bpmnElement="Collaboration_1">
          ${Array.from({ length: 300 }, (_, index) =>
            `<bpmndi:BPMNShape id="Shape_${index}" bpmnElement="Task_User"><dc:Bounds x="${index * 1000}" y="${index * 2000}" width="120" height="80"/></bpmndi:BPMNShape>`,
          ).join("")}
        </bpmndi:BPMNPlane>
      </bpmndi:BPMNDiagram>
    </bpmn:definitions>`);
  const context = await parseBpmnUserFlowContext(xmlWithDiagram);
  const compact = JSON.stringify(buildCompactBpmnUserFlowPrompt(context));

  assert.doesNotMatch(compact, /BPMNDiagram|BPMNShape|Bounds|x="|y="/);
  assert.match(compact, /"Support agent"/);
  assert.match(compact, /"Customer"/);
  assert.ok(Buffer.byteLength(compact) * 5 < Buffer.byteLength(xmlWithDiagram));
});

test("language follows diagram labels and falls back to the interface language", async () => {
  const russianContext = await parseBpmnUserFlowContext(`<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
    <bpmn:process id="P"><bpmn:laneSet id="L"><bpmn:lane id="Lane" name="Специалист">
      <bpmn:flowNodeRef>Task_1</bpmn:flowNodeRef>
    </bpmn:lane></bpmn:laneSet><bpmn:userTask id="Task_1" name="Проверить заявку"/></bpmn:process>
  </bpmn:definitions>`);
  assert.equal(detectUserFlowLanguage(russianContext, "en"), "ru");

  const unnamedContext = await parseBpmnUserFlowContext(`<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
    <bpmn:process id="P"><bpmn:userTask id="Task_1"/></bpmn:process>
  </bpmn:definitions>`);
  assert.equal(detectUserFlowLanguage(unnamedContext, "ru"), "ru");
  assert.match(buildBpmnUserFlowLanguageInstruction("en"), /ENGLISH ONLY/);
  assert.match(buildBpmnUserFlowLanguageInstruction("ru"), /ТОЛЬКО РУССКИЙ/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /screen names must be 2–4 words/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /one short line per screen/);
});

test("User Flow response validates Mermaid grouping and screen details", () => {
  const valid = {
    mermaid: `flowchart TD
  subgraph role_support["Support agent"]
    screen_review["Review request"]
  end`,
    screens: [{
      name: "Review request",
      role: "Support agent",
      elements: ["Request details"],
      transitions: ["Approve → Confirmation screen"],
    }],
  };
  assert.deepEqual(GenerateUserFlowResponse.parse(valid), valid);
  assert.deepEqual(parseBpmnUserFlowResponse(JSON.stringify(valid)), valid);
  assert.deepEqual(parseBpmnUserFlowResponse(`\`\`\`json\n${JSON.stringify(valid)}\n\`\`\``), valid);
  assert.deepEqual(parseBpmnUserFlowResponse(`Here is the result:\n\`\`\`json\n${JSON.stringify(valid)}\n\`\`\``), valid);
  assert.throws(() => parseBpmnUserFlowResponse(JSON.stringify({
    ...valid,
    mermaid: `${valid.mermaid}\n  click screen_review "https://example.com"`,
  })), /invalid Mermaid flowchart/);
  assert.throws(() => parseBpmnUserFlowResponse(JSON.stringify({
    ...valid,
    mermaid: "sequenceDiagram\n  A->>B: Click",
  })), /invalid Mermaid flowchart/);
  assert.throws(() => parseBpmnUserFlowResponse(JSON.stringify({ ...valid, screens: [] })), /empty screen list/);
  const sanitized = parseBpmnUserFlowResponse(JSON.stringify({
    ...valid,
    mermaid: `flowchart TD
  subgraph role_support["Support (agent)"]
    screen_review["Review [request] {now}"]
  end`,
  }));
  assert.match(sanitized.mermaid, /Support agent/);
  assert.match(sanitized.mermaid, /Review request now/);
  assert.throws(() => parseBpmnUserFlowResponse("```json\n{not json}\n```"), /invalid JSON/);
});
