# MARGYN AI subsystem — setup, architecture, status

> **INTERMEDIATE BUILD.** Several parts of the master mission are not finished yet. See "Status" below.
> Nothing here has been run inside Electron or against a live provider: see "What was and was not verified".

## Quick start
1. `npm install` then `npm run dev` (or your usual MARGYN workflow).
2. Open a PDF, press **Ctrl+Shift+A** (or the round ✦ button, bottom-right of the reader).
3. **Providers** tab → pick a provider → paste your **API key** → Save → Test connection.
   Live provider credentials are encrypted by Electron `safeStorage` in the main process and are not exposed to the ordinary provider UI. The separate Personal API Key Magazine deliberately reveals a saved value to its trusted local screen only when you open it, so you can view, copy, and edit your own entries.
4. **Lesson** or **Quiz** tab → choose pages → generate.
5. Tests: `npm test` (98 tests; needs the devDependency `esbuild`, installed by `npm install`).
   Benchmarks: `node --expose-gc scripts/ai-bench.js`.

Free-first default: the app starts in **FREE_ONLY**. Out of the box only Gemini models on the reviewed free list
(see below) pass the guard. To use another provider's model you must either mark it "free for my account"
(Providers tab, you attest it) or explicitly allow paid models (confirmation dialog).

## Architecture (where things live)
| Concern | Location |
|---|---|
| Provider adapters (OpenAI-compatible, Gemini, Anthropic), SSE streaming, retries, cancel, error classes | `electron/ai/engine.js`, `errors.js`, `providers.js` |
| Secure key storage | `electron/ai/keystore.js` |
| **Billing guard** (FREE_ONLY / ALLOW_PAID), model access rules, attestation | `electron/ai/billing.js` |
| Reviewed free/paid facts, official links, review dates | `electron/ai/registry.json` (single source of truth, also imported by the UI) |
| IPC surface (validated, trusted-sender only, max 2 concurrent calls, official-link allow-list) | `electron/ai/ipc.js`, `electron/preload.js` |
| Independent AI database **file** handling (atomic write, rolling backup, corruption recovery) | `electron/ai/aidb.js` → `<userData>/margyn_ai.db` |
| Independent AI database **SQL** (schema, migrations, saved/temporary scopes) | `src/db/aiDb.ts`, data access in `src/db/ai.ts` |
| Persistence modes (TEMPORARY / SAVE_SELECTED / SAVE_ALL, per category) | `src/ai/persistence.ts` |
| Templates, prompt assembly, quiz validation, context/summaries, markdown, PDF text | `src/ai/*` |
| UI (lazy-loaded; nothing loads until the panel is first opened) | `src/components/ai/*` |

The core MARGYN database (`src/db/index.ts`) is **unchanged**.

### Billing guard (FREE_ONLY)
Every generation passes `guard.check()` in the main process, before any network call. In FREE_ONLY a model is allowed only if
(a) it is on the registry's reviewed free list, (b) OpenRouter reports zero price live or the id ends in `:free`, or (c) you attested it is free for your account.
No automatic fallback can bypass it (the check is in the engine). Switching to another provider needs your approval unless you opted that fallback in.
**Limit:** MARGYN cannot see your provider account. A Gemini key attached to a billing account can be charged. The guard only stops MARGYN choosing models outside the free lists.

### Verified vs unverified facts
* Verified from Google's official pricing page (stored copy dated 2026-10-27): Gemini free-tier models `gemini-3.8-flash, 3.6-flash, 3.5-flash-lite, 3.1-flash-lite, 3-flash-preview, 2.5-pro`;
  not free: `gemini-4-argon`, `gemini-3.1-pro-preview`; free-tier content may be used by Google to improve products; official pricing/rate-limit/billing/key URLs.
* **Not verified** (shown as unavailable, never guessed): free tiers, prices and context windows for every other provider. OpenRouter prices are read live from its catalog.
* Other providers' links point to their console/site roots and were **not** opened/verified in this environment.

### Persistence (user-controlled)
Default **SAVE_SELECTED**: new lessons/quizzes/chats live in an in-memory database and vanish when MARGYN closes unless you press **Save**.
`SAVE_ALL` writes automatically; `TEMPORARY` forbids saving. Per-category overrides are implemented in code and tests; **the settings screen for them is not built yet** (see Status).
API keys are never stored in the AI database. Project export (`.margyn`) includes only *saved* AI data for that PDF, controlled by `persistence.includeInProject` (default on; toggle UI pending).

## Status against the master mission
| Area | State |
|---|---|
| Shared multi-provider engine, streaming, cancel, retries, error classes (network/DNS/TLS/region/quota/auth…) | **Done**, mock-tested |
| Secure key manager, test connection, connectivity diagnose | **Done** (UI in Providers tab) |
| Central FREE_ONLY billing guard, attestation, paid-mode confirmation, official-link allow-list | **Done**, tested |
| Providers: OpenAI, Gemini, Anthropic, DeepSeek, Qwen, OpenRouter, Groq, Mistral, xAI, custom OpenAI-compatible | **Adapters done** (live-untested) |
| Lesson Generator (templates, styles, inputs, streaming, edit, follow-up, export .md, chunking, scanned pages via cloud vision) | **Done** (not tested live) |
| Quiz Generator (plan, validation, interactive runner, results, retry incorrect, resume, history chips) | **Done** (not tested live) |
| Independent AI DB, migrations, recovery, backups, temp/saved scopes, project export/import of saved AI data | **Done**, tested |
| Persistence modes — data layer + Save buttons for lessons/quizzes/library | **Done**; **settings UI missing** |
| **AI Chat workspace** (UI + service) | **NOT BUILT** (data layer exists: `createChat/listChats/…`) |
| **Free/Paid Model Hub tabs** (backend catalog + registry exist; Providers tab shows access status per selected model) | **UI NOT BUILT** |
| **Data / Memory / Privacy settings screen**, memory injection into prompts, backup/restore buttons, usage dashboard | **NOT BUILT** (APIs exist) |
| Quiz: AI evaluation of written answers, timer/time limit, "explain this wrong answer", quiz-from-weak-areas, lesson-from-weak-areas, attempt comparison | **NOT BUILT** |
| 40-pages/day ledger, queue with pause/resume | **NOT BUILT** (target stored in policy only) |
| Dedicated AI rail entry/full-screen workspace | **NOT BUILT** (AI is a resizable side panel) |

## What was and was not verified
Ran and passed: 98 automated tests (`npm test`): engine/adapters with **mock** providers, billing guard, IPC validation, AI DB file recovery,
independent AI DB (migrations, scopes, recovery, promote, export/import) on real sql.js, prompt/quiz/context logic, and UI interaction tests in **jsdom**
(quiz flow, markdown/RTL/XSS, error banner, key entry).
**Not** done: `next build`, running Electron, any live provider call, light/dark theme eyeballing, real-device RTL check, Electron RAM/CPU/startup measurement
(only a Node-level benchmark: engine heap stayed flat over 550 large streamed generations; see `scripts/ai-bench.js`).
Sandbox note: the project's ESLint config could not be executed (it fails to load on the untouched original too).
Type-check shows no new errors apart from the missing `sql.js` type declarations in this sandbox, same as the core DB.

## Known limitations
* Free tiers change; registry data is a dated snapshot (2026-12-22 review; Google copy 2026-10-27).
* Context windows are conservative defaults; context-length errors are handled at runtime.
* Animated GIFs etc. irrelevant here; PDF page images are sent only for scanned pages or when you tick the option (≤6 pages).
* AI DB is saved ~0.8 s after changes; an abrupt power loss can lose the last second.
