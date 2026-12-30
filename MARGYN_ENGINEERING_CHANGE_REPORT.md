# MARGYN v8.4.0 engineering change report (December 2026)

Baseline: the ZIP uploaded before the connectivity repair. This report covers that repair (see AI_CONNECTIVITY_REPAIR_REPORT.md) and this mission.

## Root causes and fixes
| Area | Root cause | Fix |
|---|---|---|
| Stop | Generations queue in the renderer and a queued/hung one settled only when the engine returned; stream reads and response bodies ignored abort; search and PDF preparation got no signal; a remounted Chat lost its Stop button | Abortable waits in client and engine, search cancel over IPC, job-level abort, ownership-safe cleanup, partial answers kept on send and regenerate |
| Stop on a new chat | Rollback compared a stale `selectedId`, leaving the deleted chat selected (older builds then wrote orphan messages) | Use the live selection; `addMessage` refuses missing conversations |
| Header shortcut | AI panel existed only in the reader; a timed event could be lost on first lazy load | On-demand overlay in Chat; requested tab passed as a prop |
| Model filter | Reset by an effect, never stored | `margyn_model_filter_v1` in localStorage |
| Delete all | No modal; deleted only the loaded rows | Typed `DELETE ALL CHATS` modal; database-level delete of all `kind='chat'` rows in both scopes, flushed, with real count |
| Profile | Placeholders | `e.g. Daniel`, `e.g. Miller` |
| PDF copy/cut/paste | `PdfDrawingLayer` dropped each run's characters, so no original text could be extracted | Keep the run fields |
| Clipboard routing | A newly mounted page became "active" without the selection | Route to the canvas that owns the selection |
| White patches | Delete/Backspace fell back to drawing a redaction mask | Only explicit Ctrl+X masks; Delete just deselects original text |

## Performance
- Local history budgeting (`src/ai/chatContext.ts`): newest message whole, oldest turns dropped to fit, identical reference/file blocks sent once, only the latest regenerate variant, images from the last 2 image messages. No extra provider calls. One smaller retry on a context-length error. Synthetic 12-turn chat with a PDF block quoted 4 times: estimated 13,903 -> 5,843 tokens. Real savings depend on the chat.
- Model catalogue: 5 min cache for automatic loads, shared in-flight request, kept through transient outages; manual refresh is live.
- No latency benchmark was run against real providers.

## Rate limits and account safety
Retry-After over 30 s is no longer retried early; timed-out generations are not resent; cancelled requests never retry or fall back. Billing guards unchanged. Existing rotation across your own assigned keys is unchanged.

## Database changes
No schema changes. New `deleteAllChats()`. One-time repair assigns a stranded API key as provider default (from the connectivity repair).

## Files
Modified/added: electron/{main,preload}.js; electron/ai/{engine,ipc,keystore,providers}.js; src/ai/{abort,chatContext,client,generationJobs}.ts; src/components/ai/{AIDataManagement,ActiveProviderHub,AiPanel,AiPanelHost,AiSettingsView,ProviderSetup}.tsx; chat/ChatWorkspace.tsx; main/{AppReader,NoteModal}.tsx; reader/{PdfDrawingLayer.tsx,useInkCanvas.ts}; src/db/ai.ts; src/lib/{modelFilter,sanitizeHtml}.ts; src/types/electron.d.ts; package-lock.json; tests/{ai-connectivity.test.js,ai-reliability.test.js,chat-context.test.ts,security-wiring.test.js}; reports and docs/CONTINUATION.md.

## Test results
| Command / check | Result |
|---|---|
| `npm test` | 303 tests, 301 pass, 2 fail (both fail on the baseline too). ai-ui.test.tsx skipped by the runner (jsdom not installed) |
| `tsc --noEmit`, `npm run build`, `verify:lockfile`, `verify:production-csp`, `verify:package-layout` | pass |
| `npm run lint` | fails identically on the baseline (ESLint config "circular structure") |
| `npm run electron:build:win` | fails on Linux: `electronDist` is the host runtime |
| Windows app directory (electronDist overridden) | packaged; MARGYN.exe not executed |
| NSIS installer | NOT built (Wine hung) |
| Electron runtime, Linux, mock provider | Chat/panel/modal 16/16, PDF 12/12, filter persistence 2/2 |
| Note sanitiser in Chromium | 2/2 |
| Packaged app.asar on Linux Electron | chat script 15/15 (before the regenerate check was added) |

Remaining failures:
- "Saved library page scope": the test expects a "Pages 3-4" result on page 4 too; the app shows it on page 3 only. The test title and its expectation disagree, so behaviour was left alone.
- "chat: create, list...": two chats created in the same millisecond have no tie-break.

## Not verified
Real providers; dark theme; copy from original Persian/RTL or mixed-language PDF text (Persian was tested as pasted annotation text); copy/paste across two documents; cancelling during PDF reference preparation; Windows execution. The screenshots mentioned in the request were not attached.

## Known limitations
- Your source has no `public/logo.png`, so the rail logo shows as a broken image in these builds.
- The existing packaging config ships build-time dependencies (next, lucide-react, etc.), making the app about 1 GB unpacked. The Linux-made portable build may also carry Linux native binaries.
- Chats already copied into `.margyn` project files are not edited by Delete all.
- While one chat generates, switching to another chat still shows the streaming bubble (existing behaviour).


## Text Reader player UI refinement (December 2026)
- Reworked `src/components/reader/TextToSpeechControl.tsx` player presentation: larger readable typography, clearer playback hierarchy, larger controls, grouped speed/volume controls, and a more legible progress/timing row.
- Replaced translucent/backdrop-blurred styling with an opaque theme-surface background so the PDF and AI panel no longer show through the player.
- Increased the bottom offset from `bottom-1` to `bottom-5` and widened the responsive maximum width to 440px.
- Preserved the existing clipboard capture, native speech fallback, audio element playback, seek, stop, speed, volume, error, and close handlers. No database or prompt changes.
- Validation in this environment: TypeScript/TSX syntax transpilation only. Full `npm test`, typecheck, production build, and Electron visual/runtime verification were not run because this extracted project has no `node_modules` (the test runner stops at missing `esbuild`).


## AI Bridge automatic ZIP clipboard workflow

The Lesson and Quiz exports now use separate rolling ZIP files in the MARGYN user-data profile. Export silently replaces the previous package of the same type, updates the pending import-session association, and on Windows places the actual ZIP file reference on the system clipboard for direct pasting into compatible AI chat upload areas. The Save dialog and same-type replacement confirmation were removed. The clipboard operation is not a text-path copy.

## External AI Import — Provider independence (this mission)

### Changes
- `src/ai/bridge.ts`: External Import Engine documented as provider-independent; partial quiz acceptance; soft lesson heading warning; expanded option/answer labels (1–4, ordinals); question-start detection separates `1.` stems from `1)` options; `warnings` + `needsReview` on parse results.
- `src/components/ai/AiBridgeController.tsx`: `importContent` never touches providers; soft session match; attaches to current PDF page; sanitized error messages (no provider/network copy on this path); preview messaging aligned with mission (`Reading clipboard…`, `Parsing…`, `Import preview is ready`, `Import cancelled`, `Import completed successfully`, review notes).
- `tests/ai-bridge.test.ts`: partial acceptance, numeric options, no-guessing, lesson soft-heading, structural guard that `bridge.ts` does not import client/services.
- `docs/EXTERNAL_AI_IMPORT_PROVIDER_INDEPENDENT.md`: architecture notes.

### Success criteria coverage
1–4. Offline import path does not call providers (clipboard IPC + local parse only).
5–6. Lesson Markdown lands in Lesson workspace via existing store/renderer.
7–8. Quiz options/correct/explanation preserved; invalid answers not invented.
9. Persistence via main AI DB.
10. Internal generation path untouched (`services.ts` / `client.ts` / generate buttons still require providers).

### Test results (this mission)
`tests/ai-bridge.test.ts`: 15/15 pass (bundled with esbuild).
