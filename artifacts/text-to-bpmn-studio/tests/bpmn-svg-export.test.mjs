import test from "node:test";
import assert from "node:assert/strict";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { prepareBpmnSvgForDownload } from "../src/utils/bpmnSvgExport.ts";

globalThis.DOMParser = DOMParser;
globalThis.XMLSerializer = XMLSerializer;

const SVG_NS = "http://www.w3.org/2000/svg";
const BPMN_NS = "http://www.omg.org/spec/BPMN/20100524/MODEL";

test("SVG export preserves and inlines BPMN markers and repairs connection references", () => {
  const source = `<svg xmlns="${SVG_NS}" xmlns:xlink="http://www.w3.org/1999/xlink">
    <defs>
      <marker id="flow-arrow" markerWidth="10" markerHeight="10">
        <path d="M 1 5 L 11 10 L 1 15 Z" fill="#888" stroke="#888" />
      </marker>
    </defs>
    <g class="djs-connection" data-element-id="Flow_1">
      <g class="djs-visual">
        <path d="M 0 0 L 100 0" style="fill:none;stroke:#777;marker-end: url(&quot;#flow-arrow&quot;);marker-start: url(https://example.invalid/#missing)" />
      </g>
      <path class="djs-hit" d="M 0 0 L 100 0" />
    </g>
    <g class="djs-connection" data-element-id="Flow_2">
      <g class="djs-visual">
        <polyline points="0,10 100,10" marker-end="url(#missing-arrow)" />
      </g>
    </g>
    <g class="djs-connection" data-element-id="Association_1">
      <g class="djs-visual"><path d="M 0 20 L 100 20" /></g>
    </g>
  </svg>`;
  const bpmnXml = `<bpmn:definitions xmlns:bpmn="${BPMN_NS}">
    <bpmn:process id="Process_1">
      <bpmn:sequenceFlow id="Flow_1" sourceRef="A" targetRef="B" />
      <bpmn:association id="Association_1" sourceRef="A" targetRef="B" />
    </bpmn:process>
    <bpmn:collaboration id="Collaboration_1">
      <bpmn:messageFlow id="Flow_2" sourceRef="A" targetRef="B" />
    </bpmn:collaboration>
  </bpmn:definitions>`;

  const result = prepareBpmnSvgForDownload(source, bpmnXml);
  const document = new DOMParser().parseFromString(result, "image/svg+xml");
  const root = document.documentElement;
  const markers = Array.from(document.getElementsByTagNameNS(SVG_NS, "marker"));
  const markerById = new Map(markers.map((marker) => [marker.getAttribute("id"), marker]));
  const flowArrow = markerById.get("flow-arrow");
  const fallback = markerById.get("bpmn-arrow-end");
  const connections = Array.from(document.getElementsByTagNameNS(SVG_NS, "g"))
    .filter((element) => element.getAttribute("class") === "djs-connection");
  const flowLine = connections[0].getElementsByTagNameNS(SVG_NS, "path")[0];
  const hitLine = connections[0].getElementsByTagNameNS(SVG_NS, "path")[1];
  const fallbackLine = connections[1].getElementsByTagNameNS(SVG_NS, "polyline")[0];
  const associationLine = connections[2].getElementsByTagNameNS(SVG_NS, "path")[0];

  assert.equal(root.getAttribute("xmlns"), SVG_NS);
  assert.ok(root.getElementsByTagNameNS(SVG_NS, "defs").length > 0);
  assert.equal(flowArrow.getAttribute("markerUnits"), "strokeWidth");
  assert.equal(flowArrow.getAttribute("orient"), "auto");
  assert.equal(flowArrow.getAttribute("refX"), "11");
  assert.equal(flowArrow.getAttribute("refY"), "10");
  const originalHead = flowArrow.getElementsByTagNameNS(SVG_NS, "path")[0];
  assert.equal(originalHead.getAttribute("fill"), "#22242a");
  assert.equal(originalHead.getAttribute("stroke"), "#22242a");
  assert.equal(originalHead.getAttribute("stroke-width"), "1");
  assert.match(originalHead.getAttribute("style"), /fill: #22242a/);

  assert.equal(flowLine.getAttribute("marker-end"), "url(#flow-arrow)");
  assert.equal(flowLine.hasAttribute("marker-start"), false);
  assert.doesNotMatch(flowLine.getAttribute("style"), /marker-(?:end|start)/);
  assert.equal(hitLine.hasAttribute("marker-end"), false);
  assert.equal(fallbackLine.getAttribute("marker-end"), "url(#bpmn-arrow-end)");
  assert.equal(associationLine.hasAttribute("marker-end"), false);
  assert.equal(fallback.getAttribute("viewBox"), "0 0 20 20");
  assert.equal(fallback.getAttribute("refX"), "11");
  assert.equal(fallback.getAttribute("refY"), "10");
  assert.equal(fallback.getAttribute("markerWidth"), "10");
  assert.equal(fallback.getAttribute("markerHeight"), "10");
  assert.equal(
    fallback.getElementsByTagNameNS(SVG_NS, "path")[0].getAttribute("d"),
    "M 1 5 L 11 10 L 1 15 Z",
  );
});

test("SVG export creates defs and the standard arrowhead when the source has none", () => {
  const source = `<svg xmlns="${SVG_NS}"><g class="djs-connection" data-element-id="Flow_Only"><path d="M 0 0 L 10 0" /></g></svg>`;
  const bpmnXml = `<bpmn:definitions xmlns:bpmn="${BPMN_NS}"><bpmn:process id="P"><bpmn:sequenceFlow id="Flow_Only" sourceRef="A" targetRef="B" /></bpmn:process></bpmn:definitions>`;
  const result = prepareBpmnSvgForDownload(source, bpmnXml);
  const document = new DOMParser().parseFromString(result, "image/svg+xml");
  const marker = document.getElementById("bpmn-arrow-end");

  assert.ok(document.getElementsByTagNameNS(SVG_NS, "defs").length > 0);
  assert.ok(marker);
  assert.equal(marker.getAttribute("markerUnits"), "strokeWidth");
  assert.equal(marker.getAttribute("orient"), "auto");
  assert.equal(
    document.getElementsByTagNameNS(SVG_NS, "path")[0].getAttribute("marker-end"),
    "",
  );
  assert.equal(
    document.getElementsByTagNameNS(SVG_NS, "g")[0]
      .getElementsByTagNameNS(SVG_NS, "path")[0]
      .getAttribute("marker-end"),
    "url(#bpmn-arrow-end)",
  );
});
