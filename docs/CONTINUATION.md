# Merged AI Bridge layer (December 2026)

The AI Bridge feature set from the companion AI Bridge ZIP is integrated into this latest optimized/security baseline:
- Portable, versioned AI Bridge ZIP export with bounded nested UTF-8 paths and optional binary page images.
- Lesson Markdown and Quiz JSON/numbered-Markdown import, validation, duplicate checks, and atomic Quiz/question persistence.
- Bridge IPC routes are registered through the same trusted-renderer/frame-checked IPC wrappers as the rest of the app.
- Four Bridge shortcuts (Ctrl+L, Ctrl+Q, Ctrl+Shift+L, Ctrl+Shift+Q) open the correct AI panel tab and dispatch export/import actions after lazy mounting.
- Compact Text Reader is restored with the native system speech fallback when no ONNX engine is registered.

The optimized/security baseline remains authoritative for shared files (abort/retry handling, context budgeting, catalogue caching, HTML sanitization, PDF selection/copy behavior, delete-all chat safeguards, sender checks, and permission restrictions). Bridge-specific additions were merged into those shared files rather than replacing them wholesale.

# Current state (December 2026 mission)

Done: Stop, header shortcut, filter persistence, Delete all modal, placeholders, context budgeting, catalogue cache, retry policy, PDF clipboard/delete, security fixes, dependency patch. Details: MARGYN_ENGINEERING_CHANGE_REPORT.md, MARGYN_SECURITY_AUDIT.md.

Tests: npm test 301/303; tsc, build and verify scripts pass; lint broken on baseline.

Next steps, in order:
1. Build the installer on Windows (`npm run desktop:win`) and smoke-test with real keys.
2. Check dark theme and Persian PDF text copy.
3. Decide the "Pages 3-4" library rule; add a tie-break to chat ordering.
4. Add public/logo.png; trim packaged dependencies; review the key magazine.

---

# Earlier record (historical)

# Continuation record (intermediate build)

## Done and committed in this ZIP
See docs/AI.md "Status". New/changed files:
- electron/ai/{engine,errors,providers,keystore,billing,aidb,ipc}.js, registry.json; electron/main.js, electron/preload.js (AI handlers only)
- src/ai/*, src/db/aiDb.ts, src/db/ai.ts, src/components/ai/*, small hooks in AppReader.tsx, PdfViewer.tsx (registers the loaded PDF), AppContent.tsx (project export/import of saved AI data)
- tests/*, scripts/run-tests.js, scripts/ai-bench.js, docs/*; tsconfig excludes tests/scripts; package.json: `npm test`, devDependency esbuild.

## Exact next steps (in order)
1. Data/Memory/Privacy tab: persistence controls (use `normalizePersistence`, `CATEGORIES`), memory CRUD (`ai.listMemory/addMemory…`), clear temp/saved with confirmation, export (`exportAllSaved`), AI DB backup (`aidbBackup`) and restore, includeInProject toggle, usage view (`listUsage`). Inject memory (only when `memoryEnabled`) into chat/lesson system prompts.
2. Chat workspace (`ChatWorkspace.tsx`, `chatService.ts`): reuse `generateWithFallback` + `planContext`; conversations via `createChat/listChats/updateChat/deleteChat/clearChat/deleteMessagesFrom/updateMessage`; streaming through `useThrottledText`; edit-and-resend, regenerate, stop; PDF attachments via `loadSource`; code highlighting + math in `Markdown.tsx` (streaming-safe already). Add a "Chat" tab to `AiPanel.tsx`, optionally an expanded/full-width mode.
3. Model Hub tab: Free / Paid sub-tabs from `loadCatalog` (+ `registry.json`), show access/pricing only when verified, official links via `openOfficialLink`.
4. Quiz additions: AI rubric evaluation of open answers (label as AI-generated), timer/time limit, explain wrong answer (→ chat), weak-area quiz/lesson, attempt comparison.
5. 40-pages/day ledger in the main process (`billing.js`: add `recordPages`, daily reset), batch queue with pause/resume/cancel/retry.
6. Run `next build` + Electron smoke test; manual light/dark/RTL review; live-provider smoke tests with real keys; measure RAM/CPU in the packaged app.

## Known issues
* `LessonWorkspace` follow-up chat for unsaved (temporary) lessons works but disappears with the lesson on exit (by design).
* Providers tab shows free/paid status only for the selected model of each provider.
