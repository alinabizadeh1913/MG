# MARGYN AI Bridge — Implementation Report

## Additional completion pass

- Redesigned the floating Text Reader into a narrower, shorter player, anchored closer to the bottom edge while preserving its transport controls and progress control.
- Added native system speech fallback when the ONNX engine is unavailable; copied text remains in component memory only.
- Persisted pending Lesson/Quiz export associations locally across restarts with a seven-day expiry.
- Expanded export from one page to the AI panel source selection: active page, explicit page list/range, or all pages; each page receives ordered text, metadata and a high-quality rendered image.
- Captured the actual active Lesson/Quiz prompt and current workspace settings for the Bridge package.
- Expanded the Bridge ZIP writer entry-count limit to support large multi-page packages while retaining per-entry and total-size bounds.
- Fixed native speech fallback event-handler lifecycle and added compact speed/volume controls to the player.
- Expanded Markdown Quiz import to accept parenthesized options and Persian answer labels, and to respect the active explanation setting.

## Implemented

- Four renderer shortcuts: `Ctrl+L`, `Ctrl+Q`, `Ctrl+Shift+L`, and `Ctrl+Shift+Q`.
- Active PDF page text extraction and high-quality page-image rendering through the existing PDF.js registry and extraction adapter.
- Exact active Lesson/Quiz workspace prompt capture and active workspace configuration capture.
- Versioned portable ZIP packages with instructions, prompt, context, source text, page image, output contract, and manifest.
- Main-process ZIP writing and OS clipboard integration through explicit preload IPC methods.
- Markdown Lesson validation and native Quiz JSON / conservative numbered Markdown MCQ parsing.
- Quiz answer/type/format/difficulty/explanation validation, duplicate checks, and correct-option bounds checks.
- Stale export-session protection and exact duplicate import checks.
- Quiz result plus question persistence in one AI database transaction.
- Reuse of existing Lesson Markdown rendering, Quiz workspace, and AI result persistence.
- English architecture and workflow documentation.

## Files created

- `src/ai/bridge.ts`
- `src/components/ai/AiBridgeController.tsx`
- `docs/AI_BRIDGE.md`
- `docs/AI_BRIDGE_IMPLEMENTATION_REPORT.md`
- `tests/ai-bridge.test.ts`
- `tests/ai-bridge-zip.test.js`

## Files modified

- `electron/ai/artifacts.js`
- `electron/ai/ipc.js`
- `electron/main.js` (clipboard bridge dependency only)
- `electron/preload.js`
- `src/types/electron.d.ts`
- `src/providers/ShortcutProvider.tsx`
- `src/components/ai/AiPanelHost.tsx`
- `src/components/ai/AiPanel.tsx`
- `src/components/ai/LessonWorkspace.tsx`
- `src/components/ai/QuizWorkspace.tsx`
- `src/components/reader/TextToSpeechControl.tsx`
- `src/ai/bridge.ts` (Markdown import improvements)
- `src/components/ai/AiBridgeController.tsx` (persistent sessions)
- `src/db/ai.ts`

## Database

No schema migration or new table was added. Lesson imports use the existing `ai_results` table. Quiz imports use existing `ai_results` and `ai_questions` tables through an atomic helper. Existing persistence policy selects the saved/temp scope.

## Clipboard and ZIP

ZIP files are written atomically by the Electron main process into the application profile (`userData/ai-bridge/lesson.zip` or `quiz.zip`). No Save dialog is opened. Re-export silently replaces the prior package of the same workflow while keeping Lesson and Quiz separate. On Windows, PowerShell `Set-Clipboard -Path` places the actual file reference on the OS clipboard, allowing direct Ctrl+V attachment in compatible AI chat composers. Clipboard failure is reported explicitly; the saved package remains in the application profile.

The Bridge ZIP writer supports safe nested UTF-8 paths, binary image entries, at most 850 entries, at most 12 MB per entry, and at most 24 MB total. Unsafe or duplicate paths and malformed base64 payloads are rejected.

## Import contracts

- Lesson: Markdown with at least one heading, 20–1,500,000 characters, and a user confirmation preview.
- Quiz JSON: MARGYN question types and formats, exactly four distinct MCQ choices, exactly one valid correct option, explicit true/false booleans, open-question model answers, and explanation presence when enabled in the active quiz configuration.
- Quiz Markdown: numbered four-option MCQs only, with unique A–D labels, explicit correct-answer label, and explanation. Other Markdown quiz layouts are rejected.

## TTS

Imported Lesson content remains normal MARGYN Markdown. Users can copy Lesson text and pass it to the compact Text Reader. When an ONNX engine is unavailable, the player uses the device/browser built-in speech voice; no voice model is bundled.

## Files updated in this completion pass

- `src/components/ai/AiBridgeController.tsx`
- `src/components/ai/AiPanel.tsx`
- `src/components/ai/SourcePicker.tsx`
- `src/components/ai/LessonWorkspace.tsx`
- `src/components/ai/QuizWorkspace.tsx`
- `src/ai/bridge.ts`
- `src/components/reader/TextToSpeechControl.tsx`
- `electron/ai/artifacts.js`
- `tests/ai-bridge.test.ts`
- `tests/ai-bridge-zip.test.js`
- `docs/AI_BRIDGE.md`
- `docs/AI_BRIDGE_IMPLEMENTATION_REPORT.md`

## Verification executed for this completion pass

- All project JavaScript tests: **222 passed**, 0 failed (`node --test tests/*.test.js`).
- AI Bridge parser tests: **11 passed**, 0 failed (transpiled with the globally available TypeScript compiler and run under Node's test runner).
- AI Bridge ZIP tests: **4 passed**, 0 failed, including multi-page entry-count, duplicate-path, malformed-base64, traversal and size-limit checks.
- TypeScript/TSX syntax transpilation for the modified renderer modules: passed with zero transpilation diagnostics.
- JavaScript syntax checks for the modified Electron ZIP writer and IPC module: passed.
- Lockfile registry/security check: passed; 855 tarball URLs use the expected HTTPS npm registry.
- ZIP archive integrity (`unzip -t`) for generated test archives: passed.

## Not executed / remaining limitations

- Full `npm run typecheck` is **blocked**, not passed: this supplied source archive has no `node_modules`; React, Next.js, pdfjs-dist, drizzle-kit and Node type dependencies are unavailable. The global compiler reports missing project dependencies/types, so it cannot produce a trustworthy project typecheck.
- Production `npm run build` is **blocked**, not passed: the first build prerequisite reports that `sql.js/dist/sql-wasm.wasm` is missing because the locked `sql.js` package is not installed.
- ESLint, Electron packaging, full desktop UI interaction, real OS clipboard, actual PDF rendering inside Electron, and live database import were not exercised in an Electron runtime.
- No ONNX runtime, tokenizer, or voice model is bundled/registered in the supplied project. The working fallback is the host browser/OS speech synthesis API; voice availability and quality depend on the host OS.
- Embedded PDF figures are represented in each high-quality page render but are not extracted into separate individual image files. Scanned pages are included as images; local OCR is not bundled.

## Known limitations

- Export supports selected pages/ranges/all pages, up to 400 pages, subject to the 24 MB ZIP bound. If a package exceeds that bound, export is rejected and the user should split the range.
- Embedded figures are not separately extracted; each rendered page image includes visible figures. Scanned pages are included as images; OCR is not bundled.
- Pending export associations are stored locally for up to seven days and survive application restarts.
- Quiz import confirmation displays a validated question/answer preview, but is not yet a field-by-field correction editor.
- Clipboard path copying does not attach files automatically to third-party AI websites.
- TTS uses the device/browser built-in voice as a fallback when no ONNX-backed engine is registered; the fallback estimates duration and supports approximate seeking.

## Install and run

1. Extract this complete project archive.
2. From the `MG` project directory, run `npm ci`.
3. Run `npm run typecheck` and `npm test`.
4. Run `npm run desktop` to launch the Electron development application.
5. Open a PDF and use the four shortcuts documented in `AI_BRIDGE.md`.


## Automatic rolling export (latest change)

- `Ctrl+L` writes/replaces `userData/ai-bridge/lesson.zip` and places that ZIP file on the Windows file clipboard.
- `Ctrl+Q` writes/replaces `userData/ai-bridge/quiz.zip` and places that ZIP file on the Windows file clipboard.
- No Save dialog and no replace confirmation are used.
- Each workflow's pending import session is replaced together with its ZIP.
- The OS clipboard operation is performed in the Electron main process using a hidden, non-interactive PowerShell process (`-STA`, encoded command); the path is fixed by MARGYN and does not include user-provided shell text.
- Direct file clipboard support is currently Windows-only.
