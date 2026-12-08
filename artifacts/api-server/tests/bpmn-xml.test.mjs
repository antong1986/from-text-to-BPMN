import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BpmnModdle } from "bpmn-moddle";
import {
  buildBpmnSourceLanguageInstruction,
  buildBpmnCorrectionPrompt,
  buildBpmnDiagramFromStructure,
  cleanAssistantXml,
  correctStraightMainAxisWaypoints,
  detectBpmnSourceLanguage,
  ensureBpmnElementLabels,
  hasBpmnLabelsInWrongLanguage,
  isCompleteBpmnXml,
  normalizeBpmnLaneAndPoolBounds,
  positionBpmnEdgeLabels,
  stripBpmnDiagramSection,
  validateBpmnXml,
} from "../src/lib/bpmn-xml.ts";
import { generateBpmnXmlFromJson } from "../../text-to-bpmn-studio/src/utils/bpmnBuilder.ts";

const validXml = `<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Start" />
    <bpmn:userTask id="Task_1" name="Review request" />
    <bpmn:endEvent id="End_1" name="Done" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="End_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_1">
    <bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_1">
      <bpmndi:BPMNShape id="Start_1_di" bpmnElement="Start_1"><dc:Bounds x="100" y="100" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_1_di" bpmnElement="Task_1"><dc:Bounds x="180" y="80" width="110" height="78" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_1_di" bpmnElement="End_1"><dc:Bounds x="340" y="100" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1"><di:waypoint x="136" y="118" /><di:waypoint x="180" y="118" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_2_di" bpmnElement="Flow_2"><di:waypoint x="290" y="118" /><di:waypoint x="340" y="118" /></bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

test("BPMN generation prompt keeps only logical XML and limits the diagram size", () => {
  const routeSource = readFileSync(new URL("../src/routes/bpmn.ts", import.meta.url), "utf8");
  assert.match(routeSource, /проанализируй весь документ, включая заголовки, шаги, скобки/);
  assert.match(routeSource, /два или более разных действующих лица/);
  assert.match(routeSource, /Не своди разные роли в один плоский процесс/);
  assert.match(routeSource, /Имя participant должно быть коротким \(не более 30 символов\)/);
  assert.match(routeSource, /не задавай name и не добавляй авто-подписи/);
  assert.match(routeSource, /Не добавляй gateway только ради слияния/);
  assert.match(routeSource, /Не создавай BPMNDiagram, BPMNPlane, BPMNShape, BPMNEdge/);
  assert.match(routeSource, /строго 8–15 ключевых бизнес-задач/);
  assert.match(routeSource, /не более 5 шлюзов/);
  assert.match(routeSource, /max_tokens: 6_000/);
  assert.match(routeSource, /OPENROUTER_ATTEMPT_TIMEOUT_MS = 120_000/);
  assert.match(routeSource, /OPENROUTER_TOTAL_TIMEOUT_MS = 120_000/);
  assert.match(routeSource, /MAX_PROMPT_LENGTH = 100_000/);
});

test("rebuilds BPMN DI from process structure and recovers a response cut inside BPMNDiagram", async () => {
  const diagramStart = validXml.indexOf("  <bpmndi:BPMNDiagram");
  const truncated = `${validXml.slice(0, diagramStart)}<bpmndi:BPMNDiagram id="Diagram_partial"><bpmndi:BPMNPlane`;
  const logical = stripBpmnDiagramSection(truncated);
  assert.equal(logical.removed, true);
  assert.equal(logical.truncated, true);
  assert.ok(logical.xml.endsWith("</bpmn:definitions>"));
  assert.doesNotMatch(logical.xml, /BPMNDiagram/);

  const rebuilt = await buildBpmnDiagramFromStructure(logical.xml);
  assert.equal(await isCompleteBpmnXml(rebuilt), true);
  assert.match(rebuilt, /<bpmndi:BPMNDiagram/);
  assert.match(rebuilt, /<bpmndi:BPMNEdge/);
});

test("rebuilds lanes, participant bounds, and sequence-flow edges from logical BPMN", async () => {
  const logical = `<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  id="Definitions_Lanes" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:collaboration id="Collaboration_Lanes">
    <bpmn:participant id="Participant_Lanes" name="Process" processRef="Process_Lanes" />
    <bpmn:participant id="Participant_Ops" name="Operations" processRef="Process_Ops" />
  </bpmn:collaboration>
  <bpmn:process id="Process_Lanes">
    <bpmn:laneSet id="LaneSet_Lanes">
      <bpmn:lane id="Lane_Customer" name="Customer"><bpmn:flowNodeRef>Start_Lanes</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_Customer</bpmn:flowNodeRef></bpmn:lane>
      <bpmn:lane id="Lane_System" name="System"><bpmn:flowNodeRef>Task_System</bpmn:flowNodeRef><bpmn:flowNodeRef>End_Lanes</bpmn:flowNodeRef></bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start_Lanes" name="Start" />
    <bpmn:userTask id="Task_Customer" name="Submit request" />
    <bpmn:serviceTask id="Task_System" name="Process request" />
    <bpmn:endEvent id="End_Lanes" name="End" />
    <bpmn:sequenceFlow id="Flow_Lanes_1" sourceRef="Start_Lanes" targetRef="Task_Customer" />
    <bpmn:sequenceFlow id="Flow_Lanes_2" sourceRef="Task_Customer" targetRef="Task_System" />
    <bpmn:sequenceFlow id="Flow_Lanes_3" sourceRef="Task_System" targetRef="End_Lanes" />
  </bpmn:process>
  <bpmn:process id="Process_Ops">
    <bpmn:laneSet id="LaneSet_Ops">
      <bpmn:lane id="Lane_Ops" name="Operations"><bpmn:flowNodeRef>Start_Ops</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_Ops</bpmn:flowNodeRef><bpmn:flowNodeRef>End_Ops</bpmn:flowNodeRef></bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start_Ops" name="Start" />
    <bpmn:userTask id="Task_Ops" name="Review request" />
    <bpmn:endEvent id="End_Ops" name="End" />
    <bpmn:sequenceFlow id="Flow_Ops_1" sourceRef="Start_Ops" targetRef="Task_Ops" />
    <bpmn:sequenceFlow id="Flow_Ops_2" sourceRef="Task_Ops" targetRef="End_Ops" />
  </bpmn:process>
</bpmn:definitions>`;

  const rebuilt = await buildBpmnDiagramFromStructure(logical);
  const normalized = await positionBpmnEdgeLabels(
    await normalizeBpmnLaneAndPoolBounds(rebuilt),
  );
  assert.equal(await isCompleteBpmnXml(normalized), true);
  const { rootElement } = await new BpmnModdle().fromXML(normalized);
  const diagram = rootElement.diagrams.find((element) => element.$type === "bpmndi:BPMNDiagram");
  const planeElements = diagram.plane.planeElement;
  const shapeIds = new Set(
    planeElements.filter((element) => element.$type === "bpmndi:BPMNShape")
      .map((element) => element.bpmnElement.id),
  );
  const edgeIds = new Set(
    planeElements.filter((element) => element.$type === "bpmndi:BPMNEdge")
      .map((element) => element.bpmnElement.id),
  );
  for (const id of [
    "Start_Lanes", "Task_Customer", "Task_System", "End_Lanes",
    "Lane_Customer", "Lane_System", "Participant_Lanes",
    "Start_Ops", "Task_Ops", "End_Ops", "Lane_Ops", "Participant_Ops",
  ]) {
    assert.ok(shapeIds.has(id), `expected a shape for ${id}`);
  }
  for (const id of [
    "Flow_Lanes_1", "Flow_Lanes_2", "Flow_Lanes_3", "Flow_Ops_1", "Flow_Ops_2",
  ]) {
    assert.ok(edgeIds.has(id), `expected an edge for ${id}`);
  }

  const shapesById = new Map(
    planeElements.filter((element) => element.$type === "bpmndi:BPMNShape")
      .map((element) => [element.bpmnElement.id, element.bounds]),
  );
  const expectedRight = Math.max(
    ...["Start_Lanes", "Task_Customer", "Task_System", "End_Lanes", "Start_Ops", "Task_Ops", "End_Ops"]
      .map((id) => shapesById.get(id).x + shapesById.get(id).width),
  ) + 120;
  for (const id of ["Lane_Customer", "Lane_System", "Lane_Ops"]) {
    assert.equal(shapesById.get(id).x, 196);
    assert.equal(shapesById.get(id).x + shapesById.get(id).width, expectedRight);
  }
  for (const id of ["Participant_Lanes", "Participant_Ops"]) {
    assert.equal(shapesById.get(id).x, 160);
    assert.equal(shapesById.get(id).x + shapesById.get(id).width, expectedRight);
  }
  assert.equal(
    shapesById.get("Lane_Customer").width,
    shapesById.get("Participant_Lanes").width - 36,
  );
  assert.equal(
    shapesById.get("Lane_System").y,
    shapesById.get("Lane_Customer").y + shapesById.get("Lane_Customer").height,
  );
  assert.equal(
    shapesById.get("Participant_Lanes").height,
    shapesById.get("Lane_Customer").height + shapesById.get("Lane_System").height,
  );
});

test("spaces tasks by 140px, keeps detours inside branch lanes, and positions flow labels", async () => {
  const logical = `<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  id="Definitions_Branch" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:collaboration id="Collaboration_Branch">
    <bpmn:participant id="Participant_Branch" name="Branching process" processRef="Process_Branch" />
  </bpmn:collaboration>
  <bpmn:process id="Process_Branch">
    <bpmn:laneSet id="LaneSet_Branch">
      <bpmn:lane id="Lane_Branch" name="Operator">
        <bpmn:flowNodeRef>Start_Branch</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_First</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Gateway_Split</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_Left</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_Right</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_Shared</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>End_Branch</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start_Branch" name="Start" />
    <bpmn:userTask id="Task_First" name="Prepare request" />
    <bpmn:exclusiveGateway id="Gateway_Split" name="Choose route?" />
    <bpmn:serviceTask id="Task_Left" name="Process option A" />
    <bpmn:serviceTask id="Task_Right" name="Process option B" />
    <bpmn:userTask id="Task_Shared" name="Finalize request" />
    <bpmn:endEvent id="End_Branch" name="End" />
    <bpmn:sequenceFlow id="Flow_Branch_1" sourceRef="Start_Branch" targetRef="Task_First" />
    <bpmn:sequenceFlow id="Flow_Branch_2" sourceRef="Task_First" targetRef="Gateway_Split" />
    <bpmn:sequenceFlow id="Flow_Branch_A" name="Option A" sourceRef="Gateway_Split" targetRef="Task_Left" />
    <bpmn:sequenceFlow id="Flow_Branch_B" name="Option B" sourceRef="Gateway_Split" targetRef="Task_Right" />
    <bpmn:sequenceFlow id="Flow_Branch_C" sourceRef="Task_Left" targetRef="Task_Shared" />
    <bpmn:sequenceFlow id="Flow_Branch_D" sourceRef="Task_Right" targetRef="Task_Shared" />
    <bpmn:sequenceFlow id="Flow_Branch_3" sourceRef="Task_Shared" targetRef="End_Branch" />
  </bpmn:process>
</bpmn:definitions>`;

  let output = await buildBpmnDiagramFromStructure(logical);
  output = await normalizeBpmnLaneAndPoolBounds(output);
  output = await correctStraightMainAxisWaypoints(output);
  output = await positionBpmnEdgeLabels(output);
  const { rootElement } = await new BpmnModdle().fromXML(output);
  const plane = rootElement.diagrams.find((item) => item.$type === "bpmndi:BPMNDiagram").plane;
  const planeElements = plane.planeElement;
  const shapesById = new Map(
    planeElements.filter((item) => item.$type === "bpmndi:BPMNShape")
      .map((item) => [item.bpmnElement.id, item.bounds]),
  );
  const lane = shapesById.get("Lane_Branch");
  const pool = shapesById.get("Participant_Branch");
  assert.equal(pool.x, 160);
  assert.equal(lane.x, pool.x + 36);
  assert.ok(shapesById.get("Start_Branch").x >= lane.x + 44);
  assert.ok(lane.height >= 220);

  const columnNodes = [
    "Start_Branch", "Task_First", "Gateway_Split", "Task_Left",
    "Task_Right", "Task_Shared", "End_Branch",
  ]
    .map((id) => shapesById.get(id))
    .sort((left, right) => left.x - right.x);
  for (let index = 1; index < columnNodes.length; index += 1) {
    assert.equal(
      columnNodes[index].x - (columnNodes[index - 1].x + columnNodes[index - 1].width),
      140,
    );
  }

  const edges = planeElements.filter((item) => item.$type === "bpmndi:BPMNEdge");
  for (const edge of edges) {
    assert.ok(edge.waypoint.every((point) => point.y > pool.y + 15));
  }
  const bypass = edges.find((edge) => edge.bpmnElement.id === "Flow_Branch_B");
  assert.ok(bypass.waypoint.some((point) => point.y !== bypass.waypoint[0].y));
  const labeled = edges.find((edge) => edge.bpmnElement.id === "Flow_Branch_A");
  assert.ok(labeled.label?.bounds);
  const horizontalY = labeled.waypoint.find((point, index) =>
    index > 0 && point.y === labeled.waypoint[index - 1].y,
  )?.y;
  assert.equal(labeled.label.bounds.y, horizontalY - 18);
  assert.equal((await validateBpmnXml(output)).valid, true);
});

function straightMainAxisPairXml(
  sourceType,
  targetType,
  { obstacle = false, sourceId = "Source_1", targetId = "Target_1" } = {},
) {
  const sourceIsGateway = sourceType.endsWith("Gateway");
  const targetIsGateway = targetType.endsWith("Gateway");
  const sourceBounds = {
    x: 180,
    y: sourceIsGateway ? 94 : 80,
    width: sourceIsGateway ? 50 : 110,
    height: sourceIsGateway ? 50 : 78,
  };
  const sourceRight = sourceBounds.x + sourceBounds.width;
  const targetBounds = {
    x: sourceRight + 80,
    y: targetIsGateway ? 94 : 80,
    width: targetIsGateway ? 50 : 110,
    height: targetIsGateway ? 50 : 78,
  };
  const centerY = 119;
  const targetRight = targetBounds.x + targetBounds.width;
  const endX = targetRight + 50;
  const obstacleXml = obstacle
    ? '<bpmn:exclusiveGateway id="Gateway_Block" name="Block" />'
    : "";
  const obstacleShape = obstacle
    ? '<bpmndi:BPMNShape id="Gateway_Block_di" bpmnElement="Gateway_Block"><dc:Bounds x="' +
      (sourceRight + 10) +
      '" y="94" width="40" height="50" /></bpmndi:BPMNShape>'
    : "";

  return `<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start_1" name="Start" />
    <bpmn:${sourceType} id="${sourceId}" name="Source" />
    ${obstacleXml}
    <bpmn:${targetType} id="${targetId}" name="Target" />
    <bpmn:endEvent id="End_1" name="Done" />
    <bpmn:sequenceFlow id="Flow_Start" sourceRef="Start_1" targetRef="${sourceId}" />
    <bpmn:sequenceFlow id="Flow_Direct" sourceRef="${sourceId}" targetRef="${targetId}" />
    <bpmn:sequenceFlow id="Flow_End" sourceRef="${targetId}" targetRef="End_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_1">
    <bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_1">
      <bpmndi:BPMNShape id="Start_1_di" bpmnElement="Start_1"><dc:Bounds x="100" y="101" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="${sourceId}_di" bpmnElement="${sourceId}"><dc:Bounds x="${sourceBounds.x}" y="${sourceBounds.y}" width="${sourceBounds.width}" height="${sourceBounds.height}" /></bpmndi:BPMNShape>
      ${obstacleShape}
       <bpmndi:BPMNShape id="Target_1_di" bpmnElement="${targetId}"><dc:Bounds x="${targetBounds.x}" y="${targetBounds.y}" width="${targetBounds.width}" height="${targetBounds.height}" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_1_di" bpmnElement="End_1"><dc:Bounds x="${endX}" y="101" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_Start_di" bpmnElement="Flow_Start"><di:waypoint x="136" y="${centerY}" /><di:waypoint x="${sourceBounds.x}" y="${centerY}" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Direct_di" bpmnElement="Flow_Direct"><di:waypoint x="${sourceRight + 5}" y="${centerY}" /><di:waypoint x="${targetBounds.x - 5}" y="${centerY}" /></bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_End_di" bpmnElement="Flow_End"><di:waypoint x="${targetRight}" y="${centerY}" /><di:waypoint x="${endX}" y="${centerY}" /></bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;
}

test("cleans markdown fences, introductory text, and trailing commentary", () => {
  assert.equal(
    cleanAssistantXml(`Вот ваш XML:\n\`\`\`xml\n${validXml}\n\`\`\`\nГотово.`),
    validXml,
  );
});

test("accepts a BPMN document with valid nodes, references, shapes, and edges", async () => {
  assert.equal(await isCompleteBpmnXml(validXml), true);
  assert.deepEqual(await validateBpmnXml(validXml), { valid: true, reason: null });
});

test("fills missing task, gateway, pool, and lane names before SVG rendering", async () => {
  const unnamed = validXml
    .replace(' name="Review request"', "")
    .replace(' name="Start"', "")
    .replace(' name="Done"', "")
    .replace(
      '<bpmn:process id="Process_1" isExecutable="false">',
      '<bpmn:collaboration id="Collaboration_1"><bpmn:participant id="Participant_1" processRef="Process_1" /></bpmn:collaboration><bpmn:process id="Process_1" isExecutable="false"><bpmn:laneSet id="LaneSet_1"><bpmn:lane id="Lane_1"><bpmn:flowNodeRef>Start_1</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_1</bpmn:flowNodeRef><bpmn:flowNodeRef>End_1</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>',
    );
  const labeled = await ensureBpmnElementLabels(unnamed, "en");
  assert.match(labeled, /name="User action 1"/);
  assert.match(labeled, /name="Start"/);
  assert.match(labeled, /name="End"/);
  assert.match(labeled, /name="Business process"/);
  assert.match(labeled, /name="Lane 1"/);
  assert.equal((await validateBpmnXml(labeled)).valid, true);

  const unnamedGateway = validXml
    .replaceAll("Task_1", "Gateway_1")
    .replace(
      '<bpmn:userTask id="Gateway_1" name="Review request" />',
      '<bpmn:exclusiveGateway id="Gateway_1" />',
    );
  const labeledGateway = await ensureBpmnElementLabels(unnamedGateway, "ru");
  assert.match(labeledGateway, /name="Условие 1"/);
  assert.equal((await validateBpmnXml(labeledGateway)).valid, true);
});

test("wraps long participant and lane names at a word boundary", async () => {
  const longName = "Продавец (ДБО нашего банка)";
  const xml = validXml.replace(
    '<bpmn:process id="Process_1" isExecutable="false">',
    `<bpmn:collaboration id="Collaboration_Long_Name"><bpmn:participant id="Participant_Long_Name" name="${longName}" processRef="Process_1" /></bpmn:collaboration><bpmn:process id="Process_1" isExecutable="false"><bpmn:laneSet id="LaneSet_Long_Name"><bpmn:lane id="Lane_Long_Name" name="${longName}"><bpmn:flowNodeRef>Start_1</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_1</bpmn:flowNodeRef><bpmn:flowNodeRef>End_1</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>`,
  );
  const wrapped = await ensureBpmnElementLabels(xml, "ru");
  const { rootElement } = await new BpmnModdle().fromXML(wrapped);
  const collaboration = rootElement.rootElements.find(
    (element) => element.$type === "bpmn:Collaboration",
  );
  const process = rootElement.rootElements.find(
    (element) => element.$type === "bpmn:Process",
  );
  assert.equal(collaboration.participants[0].name, "Продавец (ДБО\nнашего банка)");
  assert.equal(process.laneSets[0].lanes[0].name, "Продавец (ДБО\nнашего банка)");
});

test("keeps merge gateway names empty while still naming split gateways", async () => {
  const xml = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
    <bpmn:process id="Process_1">
      <bpmn:startEvent id="Start_1" />
      <bpmn:userTask id="Task_A" />
      <bpmn:userTask id="Task_B" />
      <bpmn:exclusiveGateway id="Gateway_Split" />
      <bpmn:userTask id="Task_C" />
      <bpmn:exclusiveGateway id="Gateway_Merge" name="Условие 4" />
      <bpmn:endEvent id="End_1" />
      <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_A" />
      <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_A" targetRef="Gateway_Split" />
      <bpmn:sequenceFlow id="Flow_3" sourceRef="Gateway_Split" targetRef="Task_B" />
      <bpmn:sequenceFlow id="Flow_4" sourceRef="Gateway_Split" targetRef="Task_C" />
      <bpmn:sequenceFlow id="Flow_5" sourceRef="Task_B" targetRef="Gateway_Merge" />
      <bpmn:sequenceFlow id="Flow_6" sourceRef="Task_C" targetRef="Gateway_Merge" />
      <bpmn:sequenceFlow id="Flow_7" sourceRef="Gateway_Merge" targetRef="End_1" />
    </bpmn:process>
  </bpmn:definitions>`;
  const labeled = await ensureBpmnElementLabels(xml, "ru");
  const { rootElement } = await new BpmnModdle().fromXML(labeled);
  const process = rootElement.rootElements.find((element) => element.$type === "bpmn:Process");
  const split = process.flowElements.find((element) => element.id === "Gateway_Split");
  const merge = process.flowElements.find((element) => element.id === "Gateway_Merge");
  assert.equal(split.name, "Условие 1");
  assert.equal(merge.name, undefined);
});

test("rejects lane sets that omit a flow node instead of returning a partial pool", async () => {
  const partialLaneSet = validXml.replace(
    '<bpmn:process id="Process_1" isExecutable="false">',
    '<bpmn:process id="Process_1" isExecutable="false"><bpmn:laneSet id="LaneSet_1"><bpmn:lane id="Lane_1" name="Operator"><bpmn:flowNodeRef>Start_1</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_1</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>',
  );
  const result = await validateBpmnXml(partialLaneSet);
  assert.equal(result.valid, false);
  assert.match(result.reason, /должен входить ровно в одну BPMN lane/);
});

test("sizes multi-step BPMN lanes for branch extents and recalculates pool widths and moved flows", async () => {
  const names = [
    "Start_1",
    ...Array.from({ length: 14 }, (_, index) => `Task_${index + 1}`),
    "Gateway_Split",
    "Branch_Upper",
    "Branch_Lower",
    "Gateway_Merge",
    "End_1",
  ];
  const flowNodes = [
    '<bpmn:startEvent id="Start_1" name="Start"/>',
    ...Array.from({ length: 14 }, (_, index) => `<bpmn:userTask id="Task_${index + 1}" name="Step ${index + 1}"/>`),
    '<bpmn:exclusiveGateway id="Gateway_Split" name="Approve?"/>',
    '<bpmn:userTask id="Branch_Upper" name="Upper branch"/>',
    '<bpmn:userTask id="Branch_Lower" name="Lower branch"/>',
    '<bpmn:exclusiveGateway id="Gateway_Merge"/>',
    '<bpmn:endEvent id="End_1" name="End"/>',
  ].join("");
  const nodeShape = (id, x, y, width = 100, height = 80) =>
    `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${x}" y="${y}" width="${width}" height="${height}"/></bpmndi:BPMNShape>`;
  const shapes = [
    nodeShape("Start_1", 80, 200, 36, 36),
    ...Array.from({ length: 6 }, (_, index) => nodeShape(`Task_${index + 1}`, 180 + index * 150, 180)),
    nodeShape("Gateway_Split", 1120, 200, 40, 40),
    nodeShape("Branch_Upper", 1240, 50),
    nodeShape("Branch_Lower", 1240, 350),
    nodeShape("Gateway_Merge", 1390, 200, 40, 40),
    ...Array.from({ length: 6 }, (_, index) => nodeShape(`Task_${index + 7}`, 1450 + index * 150, 180)),
    nodeShape("Task_13", 2450, 350),
    nodeShape("Task_14", 2600, 350),
    nodeShape("End_1", 2750, 200, 36, 36),
  ].join("");
  const firstLaneRefs = [
    "Start_1",
    ...Array.from({ length: 12 }, (_, index) => `Task_${index + 1}`),
    "Gateway_Split",
    "Branch_Upper",
    "Branch_Lower",
    "Gateway_Merge",
    "End_1",
  ].map((id) => `<bpmn:flowNodeRef>${id}</bpmn:flowNodeRef>`).join("");
  const secondLaneRefs = ["Task_13", "Task_14"]
    .map((id) => `<bpmn:flowNodeRef>${id}</bpmn:flowNodeRef>`).join("");
  const xml = `<bpmn:definitions
    xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:di="http://www.omg.org/spec/DD/20100524/DI">
    <bpmn:collaboration id="Collaboration_1">
      <bpmn:participant id="Participant_1" name="Merchant service" processRef="Process_1"/>
    </bpmn:collaboration>
    <bpmn:process id="Process_1">
      <bpmn:laneSet id="LaneSet_1">
        <bpmn:lane id="Lane_Merchant" name="Merchant">${firstLaneRefs}</bpmn:lane>
        <bpmn:lane id="Lane_Backend" name="Backend">${secondLaneRefs}</bpmn:lane>
      </bpmn:laneSet>
      ${flowNodes}
      <bpmn:sequenceFlow id="Flow_Cross" sourceRef="Task_12" targetRef="Task_13"/>
      <bpmn:sequenceFlow id="Flow_Backend" sourceRef="Task_13" targetRef="Task_14"/>
    </bpmn:process>
    <bpmndi:BPMNDiagram id="Diagram_1">
      <bpmndi:BPMNPlane id="Plane_1" bpmnElement="Collaboration_1">
        ${shapes}
        <bpmndi:BPMNEdge id="Flow_Cross_di" bpmnElement="Flow_Cross"><di:waypoint x="2150" y="220"/><di:waypoint x="2450" y="390"/></bpmndi:BPMNEdge>
        <bpmndi:BPMNEdge id="Flow_Backend_di" bpmnElement="Flow_Backend"><di:waypoint x="2550" y="390"/><di:waypoint x="2600" y="390"/></bpmndi:BPMNEdge>
      </bpmndi:BPMNPlane>
    </bpmndi:BPMNDiagram>
  </bpmn:definitions>`;

  assert.equal(names.length, 20);
  const normalized = await normalizeBpmnLaneAndPoolBounds(xml);
  const { rootElement } = await new BpmnModdle().fromXML(normalized);
  const process = rootElement.rootElements.find((element) => element.$type === "bpmn:Process");
  const participant = rootElement.rootElements
    .find((element) => element.$type === "bpmn:Collaboration")
    .participants[0];
  const lanes = process.laneSets[0].lanes;
  const plane = rootElement.diagrams[0].plane;
  const shapesByElement = new Map(plane.planeElement
    .filter((element) => element.$type === "bpmndi:BPMNShape")
    .map((shape) => [shape.bpmnElement.id, shape]));
  const boundsFor = (id) => shapesByElement.get(id).bounds;
  const firstLaneBounds = boundsFor(lanes[0].id);
  const secondLaneBounds = boundsFor(lanes[1].id);
  const participantBounds = boundsFor(participant.id);
  const lane2Bottom = Math.max(...["Task_13", "Task_14"].map((id) => {
    const bounds = boundsFor(id);
    return bounds.y + bounds.height;
  }));

  assert.equal(firstLaneBounds.y + firstLaneBounds.height, secondLaneBounds.y);
  assert.ok(boundsFor("Branch_Upper").y >= firstLaneBounds.y);
  assert.ok(boundsFor("Branch_Lower").y + boundsFor("Branch_Lower").height <= firstLaneBounds.y + firstLaneBounds.height);
  assert.ok(boundsFor("Task_13").y >= secondLaneBounds.y);
  assert.ok(lane2Bottom <= secondLaneBounds.y + secondLaneBounds.height);
  assert.equal(participantBounds.x, 160);
  assert.equal(firstLaneBounds.x, participantBounds.x + 36);
  assert.equal(participantBounds.y, firstLaneBounds.y);
  assert.equal(
    participantBounds.width,
    Math.max(firstLaneBounds.width, secondLaneBounds.width) + 36,
  );
  assert.equal(participantBounds.y + participantBounds.height, secondLaneBounds.y + secondLaneBounds.height);
  const processRight = Math.max(...names.map((id) => {
    const bounds = boundsFor(id);
    return bounds.x + bounds.width;
  }));
  for (const lane of lanes) {
    const laneBounds = boundsFor(lane.id);
    assert.equal(laneBounds.x, participantBounds.x + 36);
    assert.equal(laneBounds.x + laneBounds.width, processRight + 120);
  }
  assert.equal(
    participantBounds.x + participantBounds.width,
    processRight + 120,
    "the pool should extend 120px past the rightmost process element",
  );

  const crossFlowEdge = plane.planeElement.find(
    (element) => element.$type === "bpmndi:BPMNEdge" && element.bpmnElement.id === "Flow_Cross",
  );
  const crossWaypoints = crossFlowEdge.waypoint;
  assert.equal(crossWaypoints[0].y, boundsFor("Task_12").y + boundsFor("Task_12").height / 2);
  assert.equal(crossWaypoints.at(-1).y, boundsFor("Task_13").y + boundsFor("Task_13").height / 2);
  for (let index = 1; index < crossWaypoints.length; index += 1) {
    const previous = crossWaypoints[index - 1];
    const current = crossWaypoints[index];
    assert.ok(previous.x === current.x || previous.y === current.y, "waypoints must remain orthogonal");
  }
});

test("creates a pool and DI shapes when a generated lane set omitted its collaboration", async () => {
  const xml = `<bpmn:definitions
    xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:di="http://www.omg.org/spec/DD/20100524/DI">
    <bpmn:process id="Process_1">
      <bpmn:laneSet id="LaneSet_1">
        <bpmn:lane id="Lane_1" name="Сотрудник">
          <bpmn:flowNodeRef>Start_1</bpmn:flowNodeRef>
          <bpmn:flowNodeRef>Task_1</bpmn:flowNodeRef>
          <bpmn:flowNodeRef>End_1</bpmn:flowNodeRef>
        </bpmn:lane>
      </bpmn:laneSet>
      <bpmn:startEvent id="Start_1" name="Начало"/>
      <bpmn:userTask id="Task_1" name="Проверить"/>
      <bpmn:endEvent id="End_1" name="Готово"/>
      <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1"/>
      <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="End_1"/>
    </bpmn:process>
    <bpmndi:BPMNDiagram id="Diagram_1">
      <bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_1">
        <bpmndi:BPMNShape id="Start_1_di" bpmnElement="Start_1"><dc:Bounds x="100" y="200" width="36" height="36"/></bpmndi:BPMNShape>
        <bpmndi:BPMNShape id="Task_1_di" bpmnElement="Task_1"><dc:Bounds x="260" y="180" width="110" height="78"/></bpmndi:BPMNShape>
        <bpmndi:BPMNShape id="End_1_di" bpmnElement="End_1"><dc:Bounds x="420" y="200" width="36" height="36"/></bpmndi:BPMNShape>
      </bpmndi:BPMNPlane>
    </bpmndi:BPMNDiagram>
  </bpmn:definitions>`;
  const normalized = await normalizeBpmnLaneAndPoolBounds(xml);
  const relabeled = await ensureBpmnElementLabels(normalized, "ru");
  const { rootElement } = await new BpmnModdle().fromXML(relabeled);
  const collaboration = rootElement.rootElements.find(
    (element) => element.$type === "bpmn:Collaboration",
  );
  const participant = collaboration.participants[0];
  const process = rootElement.rootElements.find((element) => element.$type === "bpmn:Process");
  const plane = rootElement.diagrams[0].plane;
  const shapeElements = plane.planeElement.filter((element) => element.$type === "bpmndi:BPMNShape");
  assert.equal(participant.processRef.id, process.id);
  assert.equal(participant.name, "Бизнес-процесс");
  assert.equal(plane.bpmnElement.id, collaboration.id);
  assert.ok(shapeElements.some((shape) => shape.bpmnElement.id === participant.id));
  assert.ok(shapeElements.some((shape) => shape.bpmnElement.id === "Lane_1"));
});

test("detects the dominant language and reports labels that conflict with the prompt", async () => {
  assert.equal(detectBpmnSourceLanguage("The buyer submits an order and pays online."), "en");
  assert.equal(detectBpmnSourceLanguage("Покупатель creates заказ через API."), "ru");
  assert.match(buildBpmnSourceLanguageInstruction("en"), /ЯЗЫКОВОЙ РЕЖИМ: ENGLISH/);

  const russianXml = validXml
    .replace('name="Start"', 'name="Начало"')
    .replace('name="Review request"', 'name="Проверить заявку"')
    .replace('name="Done"', 'name="Завершение"');
  assert.equal((await validateBpmnXml(russianXml, "ru")).valid, true);
  const mismatch = await validateBpmnXml(russianXml, "en");
  assert.equal(mismatch.valid, true);
  assert.match(mismatch.warnings.join("\n"), /русские подписи/);

  assert.equal((await validateBpmnXml(validXml, "en")).valid, true);
  assert.match((await validateBpmnXml(validXml, "ru")).warnings.join("\n"), /английские подписи/);
  assert.equal(hasBpmnLabelsInWrongLanguage(["Start", "Review request"], "en"), false);
  assert.equal(hasBpmnLabelsInWrongLanguage(["Начало", "Проверить заявку"], "en"), true);
  assert.equal(hasBpmnLabelsInWrongLanguage(["Проверить API"], "ru"), false);
});

test("accepts drawable task types and warns about generic task types", async () => {
  const serviceTask = validXml.replace("<bpmn:userTask ", "<bpmn:serviceTask ").replace(
    "</bpmn:userTask>",
    "</bpmn:serviceTask>",
  );
  assert.equal((await validateBpmnXml(serviceTask)).valid, true);

  const genericTask = validXml.replace("<bpmn:userTask ", "<bpmn:task ").replace(
    "</bpmn:userTask>",
    "</bpmn:task>",
  );
  const result = await validateBpmnXml(genericTask);
  assert.equal(result.valid, true);
  assert.match(result.warnings.join("\n"), /ожидаются bpmn:UserTask или bpmn:ServiceTask/);

  const manualTask = validXml.replace("<bpmn:userTask ", "<bpmn:manualTask ").replace(
    "</bpmn:userTask>",
    "</bpmn:manualTask>",
  );
  assert.equal((await validateBpmnXml(manualTask)).valid, true);
});

test("reports unresolved flow references and missing shapes", async () => {
  const unresolved = validXml.replace('targetRef="End_1"', 'targetRef="Missing_1"');
  assert.equal(await isCompleteBpmnXml(unresolved), false);
  assert.match((await validateBpmnXml(unresolved)).reason, /sourceRef или targetRef/);

  const missingShape = validXml.replace(
    '<bpmndi:BPMNShape id="Task_1_di" bpmnElement="Task_1"><dc:Bounds x="180" y="80" width="110" height="78" /></bpmndi:BPMNShape>',
    "",
  );
  assert.equal(await isCompleteBpmnXml(missingShape), false);
  assert.match((await validateBpmnXml(missingShape)).reason, /BPMNShape/);
});

test("warns about diagonal, redundant, and obstacle-crossing waypoints without rejecting XML", async () => {
  const diagonal = validXml.replace(
    '<di:waypoint x="180" y="118" />',
    '<di:waypoint x="180" y="130" />',
  );
  const diagonalResult = await validateBpmnXml(diagonal);
  assert.equal(diagonalResult.valid, true);
  assert.match(diagonalResult.warnings.join("\n"), /диагональный сегмент/);

  const redundant = validXml.replace(
    '<di:waypoint x="180" y="118" />',
    '<di:waypoint x="160" y="118" /><di:waypoint x="180" y="118" />',
  );
  const redundantResult = await validateBpmnXml(redundant);
  assert.equal(redundantResult.valid, true);
  assert.match(redundantResult.warnings.join("\n"), /чередование/);

  const crossing = validXml
    .replace('targetRef="Task_1"', 'targetRef="End_1"')
    .replace('<di:waypoint x="180" y="118" />', '<di:waypoint x="340" y="118" />');
  const crossingResult = await validateBpmnXml(crossing);
  assert.equal(crossingResult.valid, true);
  assert.match(crossingResult.warnings.join("\n"), /пересекает или касается BPMNShape "Task_1"/);
});

test("warns about BPMNEdge with too few waypoints without rejecting XML", async () => {
  const missingWaypoints = validXml.replace(
    '<di:waypoint x="136" y="118" /><di:waypoint x="180" y="118" />',
    '<di:waypoint x="136" y="118" />',
  );
  const result = await validateBpmnXml(missingWaypoints);
  assert.equal(result.valid, true);
  assert.match(result.warnings.join("\n"), /меньше двух точек waypoint/);
});

test("warns about malformed shape coordinates without rejecting parseable BPMN XML", async () => {
  const malformedBounds = validXml.replace(
    'x="180" y="80" width="110" height="78"',
    'x="NaN" y="80" width="-1" height="78"',
  );
  const result = await validateBpmnXml(malformedBounds);
  assert.equal(result.valid, true);
  assert.match(result.warnings.join("\n"), /некорректные dc:Bounds/);
});

test("accepts an orthogonal route that enters an event through its top boundary", async () => {
  const eventEntry = validXml.replace(
    '<di:waypoint x="290" y="118" /><di:waypoint x="340" y="118" />',
    '<di:waypoint x="290" y="118" /><di:waypoint x="358" y="118" /><di:waypoint x="358" y="100" />',
  );
  assert.deepEqual(await validateBpmnXml(eventEntry), { valid: true, reason: null });
});

test("accepts an orthogonal route that exits the source through its bottom boundary", async () => {
  const verticalExit = validXml.replace(
    '<di:waypoint x="136" y="118" /><di:waypoint x="180" y="118" />',
    '<di:waypoint x="118" y="136" /><di:waypoint x="118" y="200" />' +
      '<di:waypoint x="150" y="200" /><di:waypoint x="150" y="119" />' +
      '<di:waypoint x="180" y="119" />',
  );
  assert.deepEqual(await validateBpmnXml(verticalExit), { valid: true, reason: null });
});

test("corrects unobstructed main-axis Task/Gateway flows to two boundary waypoints", async () => {
  const moddle = new BpmnModdle();
  const pairs = [
    ["userTask", "serviceTask"],
    ["userTask", "exclusiveGateway"],
    ["exclusiveGateway", "serviceTask"],
  ];

  for (const [sourceType, targetType] of pairs) {
    const corrected = await correctStraightMainAxisWaypoints(
      straightMainAxisPairXml(sourceType, targetType),
    );
    const { rootElement } = await moddle.fromXML(corrected);
    const process = rootElement.rootElements.find((element) => element.$type === "bpmn:Process");
    const diagram = rootElement.diagrams.find((element) => element.$type === "bpmndi:BPMNDiagram");
    const edge = diagram.plane.planeElement.find(
      (element) => element.$type === "bpmndi:BPMNEdge" &&
        element.bpmnElement?.id === "Flow_Direct",
    );

    assert.deepEqual(
      edge.waypoint.map(({ x, y }) => ({ x, y })),
      [
        { x: 180 + (sourceType.endsWith("Gateway") ? 50 : 110), y: 119 },
        {
          x: 180 + (sourceType.endsWith("Gateway") ? 50 : 110) + 80 - 2,
          y: 119,
        },
      ],
      `${sourceType} -> ${targetType}`,
    );
    assert.deepEqual(await validateBpmnXml(corrected), { valid: true, reason: null });
  }
});

test("recognizes task-specific ID prefixes and corrects gateway-to-gateway flows", async () => {
  const moddle = new BpmnModdle();
  const specificTaskIds = await correctStraightMainAxisWaypoints(
    straightMainAxisPairXml("task", "task", {
      sourceId: "ServiceTask_SendReclamation",
      targetId: "UserTask_ReviewReclamation",
    }),
  );
  const gatewayIds = await correctStraightMainAxisWaypoints(
    straightMainAxisPairXml("exclusiveGateway", "parallelGateway", {
      sourceId: "ExclusiveGateway_StockCheck",
      targetId: "ParallelGateway_Dispatch",
    }),
  );

  for (const [xml, flowId, expected] of [
    [specificTaskIds, "Flow_Direct", [{ x: 290, y: 119 }, { x: 368, y: 119 }]],
    [gatewayIds, "Flow_Direct", [{ x: 230, y: 119 }, { x: 308, y: 119 }]],
  ]) {
    const { rootElement } = await moddle.fromXML(xml);
    const diagram = rootElement.diagrams.find((element) => element.$type === "bpmndi:BPMNDiagram");
    const edge = diagram.plane.planeElement.find(
      (element) => element.$type === "bpmndi:BPMNEdge" &&
        element.bpmnElement?.id === flowId,
    );
    assert.deepEqual(edge.waypoint.map(({ x, y }) => ({ x, y })), expected);
  }
});

test("recognizes gateway tokens embedded in target element ids", async () => {
  for (const targetId of [
    "Gateway_StockCheck",
    "ExclusiveGateway_StockCheck",
    "ParallelGateway_StockCheck",
    "InclusiveGateway_StockCheck",
  ]) {
    const xml = straightMainAxisPairXml("userTask", "task", { targetId });
    const corrected = await correctStraightMainAxisWaypoints(xml);
    const moddle = new BpmnModdle();
    const { rootElement } = await moddle.fromXML(corrected);
    const diagram = rootElement.diagrams.find((element) => element.$type === "bpmndi:BPMNDiagram");
    const edge = diagram.plane.planeElement.find(
      (element) => element.$type === "bpmndi:BPMNEdge" &&
        element.bpmnElement?.id === "Flow_Direct",
    );

    assert.deepEqual(
      edge.waypoint.map(({ x, y }) => ({ x, y })),
      [{ x: 290, y: 119 }, { x: 368, y: 119 }],
      targetId,
    );
  }
});

test("uses 50x50 defaults when gateway bounds omit width and height", async () => {
  const xml = straightMainAxisPairXml("userTask", "exclusiveGateway")
    .replace(
      '<dc:Bounds x="370" y="94" width="50" height="50" />',
      '<dc:Bounds x="370" y="94" />',
    );
  const corrected = await correctStraightMainAxisWaypoints(xml);
  const moddle = new BpmnModdle();
  const { rootElement } = await moddle.fromXML(corrected);
  const diagram = rootElement.diagrams.find((element) => element.$type === "bpmndi:BPMNDiagram");
  const gatewayShape = diagram.plane.planeElement.find(
    (element) => element.$type === "bpmndi:BPMNShape" &&
      element.bpmnElement?.id === "Target_1",
  );
  const edge = diagram.plane.planeElement.find(
    (element) => element.$type === "bpmndi:BPMNEdge" &&
      element.bpmnElement?.id === "Flow_Direct",
  );

  assert.equal(gatewayShape.bounds.width, 50);
  assert.equal(gatewayShape.bounds.height, 50);
  assert.deepEqual(
    edge.waypoint.map(({ x, y }) => ({ x, y })),
    [{ x: 290, y: 119 }, { x: 368, y: 119 }],
  );
  assert.deepEqual(await validateBpmnXml(corrected), { valid: true, reason: null });
});

test("routes a blocked main-axis flow around an intervening BPMNShape", async () => {
  const xml = straightMainAxisPairXml("userTask", "serviceTask", { obstacle: true });
  const corrected = await correctStraightMainAxisWaypoints(xml);
  const moddle = new BpmnModdle();
  const { rootElement } = await moddle.fromXML(corrected);
  const diagram = rootElement.diagrams.find((element) => element.$type === "bpmndi:BPMNDiagram");
  const edge = diagram.plane.planeElement.find(
    (element) => element.$type === "bpmndi:BPMNEdge" &&
      element.bpmnElement?.id === "Flow_Direct",
  );
  assert.deepEqual(
    edge.waypoint.map(({ x, y }) => ({ x, y })),
    [
      { x: 290, y: 119 },
      { x: 290, y: 164 },
      { x: 368, y: 164 },
      { x: 368, y: 119 },
    ],
  );
  assert.deepEqual(await validateBpmnXml(corrected), { valid: true, reason: null });
});

test("accepts generated gateway geometry and warns rather than rejecting tight spacing", async () => {
  const generated = generateBpmnXmlFromJson({
    nodes: [
      { id: "start", type: "start", name: "Start" },
      { id: "gateway", type: "gateway", gatewayType: "exclusive", name: "Choose" },
      { id: "human", type: "userTask", name: "Review" },
      { id: "automatic", type: "serviceTask", name: "Notify" },
      { id: "end", type: "end", name: "Done" },
    ],
    edges: [
      { from: "start", to: "gateway" },
      { from: "gateway", to: "human" },
      { from: "gateway", to: "automatic" },
      { from: "human", to: "end" },
      { from: "automatic", to: "end" },
    ],
  });
  const validResult = await validateBpmnXml(cleanAssistantXml(generated));
  assert.equal(validResult.valid, true);
  assert.deepEqual(validResult.warnings, undefined);

  const tightGatewayBranch = generated.replace(
    /(<bpmndi:BPMNShape id="Node_3_di"[^>]*><dc:Bounds x=")(\d+)"/,
    (_match, prefix, x) => `${prefix}${Number(x) - 100}"`,
  );
  const tightSpacingResult = await validateBpmnXml(cleanAssistantXml(tightGatewayBranch));
  assert.equal(tightSpacingResult.valid, true);
  assert.match(tightSpacingResult.warnings.join("\n"), /ближе 80 px/);

  const crowdedBranchRows = generated.replace(
    /(<bpmndi:BPMNShape id="Node_4_di"[^>]*><dc:Bounds x="\d+" y=")\d+"/,
    (_match, prefix) => `${prefix}120"`,
  );
  const crowdedRowsResult = await validateBpmnXml(cleanAssistantXml(crowdedBranchRows));
  assert.equal(crowdedRowsResult.valid, true);
  assert.match(crowdedRowsResult.warnings.join("\n"), /разнесены по Y минимум на 120 px/);
});

test("reports missing definitions, BPMNDiagram, and XML syntax errors", async () => {
  assert.match((await validateBpmnXml("Текст без XML")).reason, /Отсутствует корневой тег/);

  const missingDiagram = validXml.replace(
    /<bpmndi:BPMNDiagram[\s\S]*?<\/bpmndi:BPMNDiagram>/,
    "",
  );
  assert.match((await validateBpmnXml(missingDiagram)).reason, /Не найден блок BPMNDiagram/);

  const malformed = validXml.replace("</bpmn:process>", "</bpmn:wrong>");
  assert.match((await validateBpmnXml(malformed)).reason, /Ошибка парсинга синтаксиса XML/);
});

test("builds the one-shot self-correction prompt with the exact failure and first XML", () => {
  const prompt = buildBpmnCorrectionPrompt("Оформить заявку.", "<broken-xml>", "Не найден блок BPMNDiagram.");
  assert.match(prompt, /Твой предыдущий XML-код не прошел валидацию из-за ошибки: Не найден блок BPMNDiagram\./);
  assert.match(prompt, /ИСКЛЮЧИТЕЛЬНО чистый, валидный BPMN 2\.0 XML код без лишних слов/);
  assert.match(prompt, /Оформить заявку\./);
  assert.match(prompt, /<broken-xml>/);
});
