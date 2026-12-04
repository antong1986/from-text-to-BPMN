---
name: Selection edit geometry
description: Why selection edits must mutate the live modeler and preserve unrelated diagram geometry.
---
Selection-scoped AI edits must use atomic JSON operations against the live bpmn-js modeler rather than rebuilding XML and calling importXML. Before sending an edit, save XML directly from the current modeler and send the selected elements' id, type, name, and flow endpoints (excluding labels). Resolve returned operations by ID first, then by the exact visible element name. Preserve existing shape IDs and coordinates; for insertions, move affected downstream neighbors right and let modeling.moveElements update attached flow waypoints.
**Why:** the user requires true in-place edits; full XML regeneration shifts manually arranged blocks and reroutes unrelated arrows.
**How to apply:** give the model only selected nodes/flows and local neighbor context. Fresh modeler XML prevents stale React state from breaking imports, while endpoint and name hints help recover selections whose IDs differ. Validate operation references and selection scope, but do not reject edits for geometry, degree counts, or gateway-pair structure. Keep update/insert_between/append/remove operations, and return an empty list when no change is needed.

## AI edits that change nothing
The model may return an empty operation list instead of a real edit.
**Why:** relaying a claimed change that did not reach the canvas makes users think the editor failed.
**How to apply:** show a no-change response when the operation list is empty; only update export/specification state after operations were applied and XML saved.
