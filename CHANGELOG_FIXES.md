# MARGYN 10.6.0 — Focused Audit Fixes

This change set addresses the supplied Independent Source Audit while preserving the existing application architecture, UI, account model, partition naming, public IPC surface and background-throttling behavior. Automatic tab hibernation/unload was intentionally not introduced because third-party drafts and page state may exist only in renderer memory.

## Files changed

- `electron/backup.js` — Replaced the fixed Chromium directory allowlist with recursive account-partition capture, SHA-256 post-copy verification, authenticated backup metadata/header and mandatory encrypted exports.
- `electron/externalAiBrowser.js` — Preserved safe cookie-vault behavior, prevented CHIPS downgrade through Electron 44's public cookie setter, added renderer/Service Worker quiescence checks and propagated per-account flush failures.
- `electron/main.js` — Replaced the 700 ms quit path with bounded verified flush plus an explicit failure decision; routed restore restart through the same safe shutdown and added opt-in CPU/RAM/GPU-process and browser timing logs.
- `tests/backup.test.js` — Added focused tests for recursive Chromium storage coverage, CHIPS metadata preservation, encryption enforcement, authenticated headers and same-size concurrent file changes.
- `tests/external-ai-browser.test.js` — Added tests for CHIPS no-downgrade behavior, Service Worker quiescence and flush failure propagation.
- `tests/external-ai-ui.test.js` — Added regression checks for verified shutdown, restore restart and preserved External AI fullscreen behavior.
- `README.md` — Updated current product/version references and release output directory to 10.6.0.
- `LICENSE.md` — Updated the current license version field to 10.6.0.
- `ARCHITECTURE_NOTES.md` — Documented the unchanged account architecture and the implemented backup, shutdown and performance-measurement boundaries.
- `BACKUP_AND_PERSISTENCE.md` — Replaced stale storage-coverage statements with the current backup/restore coverage, explicit limitations and safe-operating notes.
- `src/components/ai/AiPanel.tsx` — Preserved the previously delivered External AI full-workspace fullscreen behavior and panel restore logic.
- `src/components/ai/ExternalAiBrowser.tsx` — Preserved the previously delivered External AI fullscreen portal and native-view bounds alignment.
- `EXTERNAL_AI_FULLSCREEN_FIX_REPORT.md` — Retained the technical report for the previously delivered fullscreen correction.
- `SHA256SUMS.txt` — Recomputed the checksum manifest for every project file other than the manifest itself.
- `CHANGELOG_FIXES.md` — Added this file-level record of the audit remediation.

## Verification

- Focused backup / External AI regression suite: **70 passed, 0 failed**.
- Full direct JavaScript test suite: **364 passed, 3 failed**. The same three failures were present in the pre-change baseline: one stale AI-tab layout assertion and two orange-accent contrast assertions.
- `node --check` passed for all modified JavaScript files; TypeScript transpile syntax passed for both modified TSX files.
- Semantic `tsc --noEmit` could not run because project dependencies/type definitions are not installed in this environment (`@types/node`, React and React DOM types are missing).
- Real Electron E2E, live provider sign-in/restore, Windows installer, uninstall/reinstall and hardware performance benchmarks were not run in this environment.
