---
name: Selection edit geometry
description: Why AI edits of selected diagram elements restore original bounds/waypoints instead of trusting the refinement merge layout.
---
The generic refinement merge re-runs the auto-layout (gateway branch spacing shifts subtrees), which moves unselected shapes on hand-edited diagrams.
**Why:** the user's selection-edit requirement forbids changing coordinates of unselected parts.
**How to apply:** for selection-scoped edits, keep every pre-existing shape's original bounds and every untouched flow's original waypoints; route only new/rewired flows. The server also force-restores unselected nodes/flows the model altered. Selection-edit graphs use BPMN XML ids as node ids.

## AI edits that change nothing
The model sometimes replies "added step X" while returning an identical graph. The API reports `changed: false` with its own message, and the frontend compares diagram structure before redrawing.
**Why:** relaying the model's claim made the user think the canvas failed to refresh.
**How to apply:** never show the model's summary unless the diagram actually changed.
