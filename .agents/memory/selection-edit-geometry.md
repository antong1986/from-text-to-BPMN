---
name: Selection edit geometry
description: Why AI edits of selected diagram elements restore original bounds/waypoints instead of trusting the refinement merge layout.
---
The generic refinement merge re-runs the auto-layout (gateway branch spacing shifts subtrees), which moves unselected shapes on hand-edited diagrams.
**Why:** the user's selection-edit requirement forbids changing coordinates of unselected parts.
**How to apply:** for selection-scoped edits, keep every pre-existing shape's original bounds and every untouched flow's original waypoints; route only new/rewired flows. The server also force-restores unselected nodes/flows the model altered. Selection-edit graphs use BPMN XML ids as node ids.
