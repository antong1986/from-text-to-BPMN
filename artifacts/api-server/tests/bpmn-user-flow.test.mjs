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
  sanitizeBpmnUserFlowMermaid,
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

test("User Flow prompt excludes fully automated processes and preserves only human-facing paths", async () => {
  const context = await parseBpmnUserFlowContext(collaborationXml);
  const compact = buildCompactBpmnUserFlowPrompt({
    ...context,
    processes: [
      ...context.processes,
      {
        process: "Background automation",
        pool: "No user-facing work",
        roles: [],
        nodes: [{ id: "Auto_1", type: "serviceTask", name: "Run in background" }],
        edges: [],
      },
    ],
  });

  assert.equal(compact.p.length, 2);
  assert.doesNotMatch(JSON.stringify(compact), /Background automation|Run in background/);
  assert.match(JSON.stringify(compact), /Support agent|Customer/);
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
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /gateway branches with their conditions/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /exactly flowchart TD/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /exactly id\{"Question or condition\?"\}/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /Every outgoing edge from a diamond MUST have a short, visible branch label/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /Use only the one-way arrow -->/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /Preserve every loop explicitly present in the BPMN/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /validation failures that return to a form or task for correction/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /exact role indicated by its BPMN lane assignment/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /3–6 words/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /40–60 lines/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /outgoing transitions immediately after it/);
  assert.match(BPMN_USER_FLOW_SYSTEM_PROMPT, /Return ONLY clean Mermaid diagram code/);
  assert.doesNotMatch(BPMN_USER_FLOW_SYSTEM_PROMPT, /Return only valid JSON/);
  assert.doesNotMatch(BPMN_USER_FLOW_SYSTEM_PROMPT, /screenRegistry|\bscreens?\b/i);
});

test("User Flow response extracts plain or fenced Mermaid instead of parsing a JSON wrapper", () => {
  const valid = `flowchart TD
  subgraph role_support["Support agent"]
    action_review["Review request"]
    action_review --> action_resolved["Resolve request"]
  end`;
  assert.deepEqual(GenerateUserFlowResponse.parse({ mermaid: valid }), { mermaid: valid });
  assert.deepEqual(parseBpmnUserFlowResponse(valid), { mermaid: valid });
  assert.deepEqual(parseBpmnUserFlowResponse(`\`\`\`mermaid\n${valid}\n\`\`\``), { mermaid: valid });
  assert.deepEqual(parseBpmnUserFlowResponse(`Result:\n\`\`\`\n${valid}\n\`\`\``), { mermaid: valid });
  assert.deepEqual(parseBpmnUserFlowResponse(`\uFEFF${valid}`), { mermaid: valid });

  const normalizeCases = [
    {
      input: `\`\`\`mermaid\ngraph TD\n  action_review["Review request"] --> |Yes| action_approve["Approve"]\n\`\`\``,
      expected: `flowchart TD\n  action_review["Review request"] -->|Yes| action_approve["Approve"]`,
    },
    {
      input: `flowchart TD\n  decision_funds{"Funds available?"} --> action_approve["Approve"]`,
      expected: `flowchart TD\n  decision_funds{"Funds available?"} --> action_approve["Approve"]`,
    },
    {
      input: `flowchart TD\n  action_review["Review request"] --> action_approve["Approve"]`,
      expected: `flowchart TD\n  action_review["Review request"] --> action_approve["Approve"]`,
    },
  ];
  for (const { input, expected } of normalizeCases) {
    assert.deepEqual(parseBpmnUserFlowResponse(input), { mermaid: expected });
  }
  for (const mermaid of ["", "sequenceDiagram\n  A->>B", `{"mermaid":"${valid}"}`]) {
    assert.throws(() => parseBpmnUserFlowResponse(mermaid), /flowchart TD|unsupported Mermaid flowchart/);
  }
  assert.throws(
    () => parseBpmnUserFlowResponse(`flowchart TD\n  action_review["Review request"]`),
    /without transition arrows \(-->\).*may be truncated/,
  );
  const sanitized = parseBpmnUserFlowResponse(`flowchart TD
  subgraph role_support[Support (agent)]
    action_review[Review [request] {now}]
    action_review --> action_done["Done"]
  end`);
  assert.match(sanitized.mermaid, /role_support\["Support \(agent\)"\]/);
  assert.match(sanitized.mermaid, /action_review\["Review \[request\] \{now\}"\]/);
});

test("User Flow parsing preserves two roles, gateway branches, and quoted text in complex diagrams", async () => {
  const context = await parseBpmnUserFlowContext(collaborationXml);
  const compact = buildCompactBpmnUserFlowPrompt(context);
  const raw = `\`\`\`mermaid
flowchart TD
  subgraph role_support["Support agent"]
    action_review["Review request"]
    action_review --> decision_approved{"Request "approved"?"}
    decision_approved -->|Yes| action_respond["Send response"]
    decision_approved -->|No| action_request_info["Ask for more information"]
  end
  subgraph role_customer["Customer"]
    action_request_info --> action_provide_info["Provide requested details"]
    action_respond --> end_customer(["Read the response"])
  end
\`\`\``;
  const parsed = parseBpmnUserFlowResponse(raw);

  assert.deepEqual(compact.p[0].r, ["Support agent"]);
  assert.deepEqual(compact.p[1].r, ["Customer"]);
  assert.match(parsed.mermaid, /subgraph role_support\["Support agent"\]/);
  assert.match(parsed.mermaid, /subgraph role_customer\["Customer"\]/);
  assert.match(parsed.mermaid, /decision_approved\{"Request 'approved'\?"\}/);
  assert.match(parsed.mermaid, /decision_approved -->\|Yes\| action_respond/);
  assert.match(parsed.mermaid, /decision_approved -->\|No\| action_request_info/);
});

test("backend sanitization quotes node labels and normalizes subgraphs, arrows, and Mermaid shapes", () => {
  const sanitized = sanitizeBpmnUserFlowMermaid(`\`\`\`mermaid
graph LR;
subgraph Клиент;
  start(["Открыть форму "оплаты""]) --> input[[Ввести сумму и реквизиты]];
  input --> check_balance{{Средств достаточно?}};
  check_balance --> |Да| success(Подтвердить платеж);
  check_balance --> |Нет| failed[Показать ошибку: недостаточно средств];
end;
\`\`\``);

  assert.equal(sanitized, `flowchart TD
subgraph role_1["Клиент"]
  start(["Открыть форму 'оплаты'"]) --> input[["Ввести сумму и реквизиты"]]
  input --> check_balance{{"Средств достаточно?"}}
  check_balance -->|Да| success("Подтвердить платеж")
  check_balance -->|Нет| failed["Показать ошибку: недостаточно средств"]
end`);
});
