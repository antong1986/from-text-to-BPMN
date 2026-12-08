# Artefactor

Turns written business-process descriptions into editable BPMN diagrams, specifications, database schemas, User Flows, and Customer Journey Maps.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/text-to-bpmn-studio run dev` — run the BPMN Studio web app
- `pnpm --filter @workspace/text-to-bpmn-studio run typecheck` — check the web app
- `pnpm --filter @workspace/api-server run typecheck` — check the API server
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- Required secret: `AI_API_KEY` — Google Gemini key; store it in Replit Secrets, never in source or `.env`
- Premium checkout currently offers only Lemon Squeezy in USD. The 1plat SBP checkout is commented out for now; retain its signed webhook so existing invoices can still settle, and restore the selector when SBP is added again.
- Lemon Squeezy callbacks use `POST /api/payment/webhook-lemonsqueezy`: subscribe to `subscription_created`, `subscription_payment_success`, and `subscription_expired`. `subscription_cancelled` must not revoke paid access. Webhook signing supports `LEMONSQUEEZY_WEBHOOK_SECRET` with the existing `LEMON_SQUEEZY_WEBHOOK_SECRET` as a compatibility alias.
- `POST /api/feedback` delivers public feedback to Telegram. Configure `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in each API environment; without both, submissions receive an explicit unavailable response.
- Gemini endpoint and model are configured on the API Server artifact; the web app calls it through same-origin `/api` routes.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- Frontend: React, Vite, Tailwind CSS, bpmn-js
- API: Express 5
- Validation: Zod
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/text-to-bpmn-studio` — Artefactor frontend
- `artifacts/api-server` — shared backend, including Gemini generation routes
- `lib/api-spec/openapi.yaml` — source of truth for the API contract

## Architecture decisions

- Frontend and API use same-origin `/api` routing so local and published use the same path and do not depend on a hardcoded backend URL.
- Gemini requests and the API key stay server-side.
- All AI actions, including diagram creation, specification generation, SQL schema generation, and selection edits, require a signed-in account and use the same three-credit free quota. Reserve quota before provider calls to prevent concurrent requests from exceeding the allowance.
- Use a compact graph prompt with a concrete JSON example and JSON-object mode. Normalize markdown fences and missing names before validation; missing names must not prevent rendering. Keep invalid IDs/references explicit errors rather than inventing graph structure. Specification generation remains Markdown.

## Product

- Create BPMN diagrams from process descriptions, edit the diagram, and export BPMN XML, SVG, SQL schema, Markdown, and DOCX.
- Generate a technical specification and SQL schema from the current BPMN XML.

## User preferences

- Preserve the uploaded app's Russian-language interface and existing workflow.
- Generation failures must display exactly: «Не удалось построить диаграмму: модель перегружена. Попробуйте повторить запрос позже.». The user explicitly requested this wording.
- For the specification-generation error popup, use «Достигнут лимит запросов. Описание сохранено — повторите запрос позже.» and a dismiss (×) button. The user requested this specifically for the ТЗ popup, without raw HTTP errors.

## Gotchas

- Do not copy the uploaded archive's `.env` into the project; it contained a key that must be rotated.
- The Google Gemini OpenAI-compatible base URL is `https://generativelanguage.googleapis.com/v1beta/openai`, not the generic `https://googleapis.com` host.
- Gemini 1.5 models are no longer supported. The user requested a temporary return to `gemini-3.6-flash` because `gemini-3.1-pro-preview` returned quota errors (429).

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
