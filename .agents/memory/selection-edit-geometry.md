---
name: Selection edit geometry
description: Why AI edits of selected diagram elements restore original bounds/waypoints instead of trusting the refinement merge layout.
---
The generic refinement merge re-runs auto-layout. For selection-scoped edits, preserve geometry outside the selected area and its immediate neighbors, but allow those neighbors to move right/down to make room for inserted or replaced steps. Reroute flows touching moved elements.
**Why:** selection edits need room for new steps without shifting unrelated parts of hand-edited diagrams.
**How to apply:** use the selected BPMN XML ids to determine the local movable region, preserve bounds/waypoints outside that region, and validate only unique node ids plus references to existing nodes. Do not reject selection edits for geometry, degree counts, or gateway-pair structure. Selection-edit graph node ids are BPMN XML ids.

## AI edits that change nothing
The model sometimes replies "added step X" while returning an identical graph. The API reports `changed: false` with its own message, and the frontend compares diagram structure before redrawing.
**Why:** relaying the model's claim made the user think the canvas failed to refresh.
**How to apply:** never show the model's summary unless the diagram actually changed.
