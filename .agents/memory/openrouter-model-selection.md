---
name: OpenRouter model selection
description: The deliberate model choice for BPMN generation in Text-to-BPMN Studio.
---

Use the exact model ID `google/gemini-3.8-flash` for BPMN generation, without a `:free` suffix or dynamic free-model router. The BPMN XML request uses `max_tokens: 6000` to support long process descriptions. Keep the API key in Replit Secrets and never expose its value.

**Why:** OpenRouter stopped serving the previously selected Gemini 2.5 Flash model on December 1, 2026, and the user approved switching to Gemini 3.8 Flash. The user later explicitly requested a 6,000-token output cap for reliable processing of long Markdown specifications.

**How to apply:** Keep the model pinned in the backend unless the user asks to change it. Preserve the 6,000-token limit for BPMN XML generation; pair it with a clear instruction not to omit required XML. Treat a timeout while reading the response body as a model timeout, not invalid XML, and do not send an empty response into self-correction. Diagnose API-key, quota, or response-format errors without silently switching to a different model.
