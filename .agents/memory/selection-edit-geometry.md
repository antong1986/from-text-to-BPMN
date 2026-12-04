---
name: Selection edit geometry
description: Why selection edits must mutate the live modeler and preserve unrelated diagram geometry.
---
Selection-scoped AI edits must use atomic JSON operations against the live bpmn-js modeler rather than rebuilding XML and calling importXML. Preserve existing shape IDs and coordinates; for insertions, move affected downstream neighbors right and let modeling.moveElements update attached flow waypoints. Save the live model as XML into application state without importing it again.
**Why:** the user requires true in-place edits; full XML regeneration shifts manually arranged blocks and reroutes unrelated arrows.
**How to apply:** give the model only selected nodes/flows and local neighbor context. Validate operation references and selection scope, but do not reject edits for geometry, degree counts, or gateway-pair structure. Keep update/insert_between/append/remove operations, and return an empty list when no change is needed.

## AI edits that change nothing
The model may return an empty operation list instead of a real edit.
**Why:** relaying a claimed change that did not reach the canvas makes users think the editor failed.
**How to apply:** show a no-change response when the operation list is empty; only update export/specification state after operations were applied and XML saved.
