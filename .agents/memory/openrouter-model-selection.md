---
name: OpenRouter model selection
description: The deliberate model choice for BPMN generation in Text-to-BPMN Studio.
---

Use the exact model ID `google/gemini-3.8-flash` for BPMN generation, without a `:free` suffix or dynamic free-model router. Ask the model for logical BPMN structure only; the backend builds BPMN DI, including lane geometry and sequence-flow routes. Keep the API key in Replit Secrets and never expose its value.

**Why:** OpenRouter stopped serving the previously selected Gemini 2.5 Flash model on December 1, 2026, and the user approved switching to Gemini 3.8 Flash. The user requested logical-only model output and backend layout to prevent long BPMN-DI sections from truncating.

**How to apply:** Keep the model pinned in the backend unless the user asks to change it. Maintain the 6,000-token budget while responses contain logical BPMN only; rebuild or recover BPMN DI programmatically, including lane sets. Treat a timeout while reading the response body as a model timeout, not invalid XML, and do not send an empty response into self-correction. Diagnose API-key, quota, or response-format errors without silently switching to a different model.
