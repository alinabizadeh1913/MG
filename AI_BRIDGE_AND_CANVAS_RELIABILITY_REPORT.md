# AI Bridge and Infinite Canvas reliability report

## Root causes and fixes
1. **Canvas "Clear current page" / Delete did nothing.** Infinite Canvas ink is always page 1, but the clear targeted the reader's page number, which can carry over from another document. Fixed with `src/lib/inkPage.ts`.
2. **Repeated Delete added empty undo steps.** An already-cleared layer no longer records another step.
3. **Backup Windows clipboard script could not parse** (lines joined with a literal backtick-n). Fixed; PowerShell 7.4 parser: 17 errors before, 0 after.
4. **Large images crashed the ZIP writer** ("Maximum call stack size exceeded") in the Base64 check. Fixed in all copies of that check.
5. **Audio export could use an old page** from a hidden Lesson tab. It now resolves against the page on screen, and the Lesson selection is published while hidden.
6. **Audio replace/delete confirmation used the page shown at confirm time.** It now closes on page or document change. Enter (replace) and Escape work.
7. **Enter on the focused Cancel button confirmed the import.** Fixed.
8. **The `lesson` code fence was stored with imported lessons.** Now removed.
9. An unknown current page now refuses the import instead of using page 1.

## Added safeguards
- Each AI Bridge ZIP is read back and CRC-checked before it replaces the previous one.
- Exports are serialized in the main process; leftover partial files are removed.
- Audio export says when the AI Bridge folder was opened.

## Verification
- `tsc --noEmit`: clean. `next build` and CSP check: pass.
- `npm test`: 490 pass, 5 fail. The same 5 fail on the untouched project:
  lesson "short" validation, saved-library page scope, AI tab layout, two orange-accent contrast checks.
  A sixth, the chat list test, fails intermittently (module not changed).
- Two tests were updated: the page-1 fallback (now expects refusal) and the audio page-selection source check.
- Electron on Linux (Xvfb), production build:
  - Canvas: Delete, toolbar clear, clear all, undo/redo, navigation, saved database. The original build fails Delete and toolbar clear.
  - Lesson export/import on page 77, Enter/Cancel, quiz import, audio lesson export, audio file import and replace.
  - Persistence: after an app restart, a cleared PDF page stayed cleared and the other page kept its ink; a canvas kept its ink, and after clearing stayed empty on the next restart.
  - Split view: Delete cleared only the focused canvas.
  - Import while switching: changing page, or bringing another document to the front, with the dialog open still saved to the document and page named in the dialog.
  - Repeated Ctrl+Shift+L and Enter presses created one record.

## Measurements (Linux sandbox, software rendering; not representative of your hardware)
- One-page lesson export: 487 ms first run, 63-69 ms repeat.
- 22 MB package: write about 180 ms, verification about 7 ms (median of 5, warm disk cache).
- Longest main-process round trip sampled during export: 4-7 ms (few samples, exports are short).
- 25-page export (2.7 MB ZIP): 0.8 s, memory +17 MB, longest renderer gap 45 ms, main-process round trip up to 9 ms.
- 75-page export (8.2 MB ZIP): 1.7 s, memory +15 MB, longest renderer gap 50 ms, main-process round trip up to 47 ms.
- The test pages are text only; image-heavy PDFs will be larger and slower. One run each. Memory was sampled, so short peaks can be missed. CPU and GPU were not measured.

## Not verified / limitations
- **Windows was not available.** Real clipboard copy, Explorer opening and clipboard audio import need a Windows check.
- Not exercised: a full installer build.
- Lesson/quiz import reads clipboard text; audio import takes one audio file. Returned multi-page audio ZIPs must be extracted by hand.
- Audio corruption detection checks the file signature only.
- Page images still cross IPC as Base64 (bounded by the 24 MB package limit).
- A very short pasted lesson is still accepted with a warning; an older test expects rejection.
