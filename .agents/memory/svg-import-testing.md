---
name: SVG import testing
description: Why SVG→BPMN import must be tested against real bpmn-js exports, and the export quirks that broke it.
---
Test SVG→BPMN import against an SVG produced by bpmn-js `saveSVG()` (rendered in headless Chromium), with and without `class`/`data-element-id` stripped, plus a non-bpmn-js SVG.

**Why:** a hand-written fixture passed while real user files failed. Real bpmn-js exports differ:
- each connection's arrowhead is a `<path>` inside `<marker>` that comes *before* the line path; the `djs-hit` path holds clean waypoints;
- service-task gear icons contain a `<circle>` (naive "has circle → event" breaks tasks); user-task icons are curved paths only;
- event/gateway/flow captions live in separate `g.djs-shape[data-element-id$="_label"]` groups.

**How to apply:** when changing svgToBpmnXml, bundle a harness with esbuild (`--loader:.css=empty`) that imports BPMN XML into bpmn-js Viewer, exports SVG, converts it back, and checks node types, names and flow source/target.
