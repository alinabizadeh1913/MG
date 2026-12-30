# Integrated Backup, Import/Export, and Performance Repair

This report documents the integrated MARGYN changes in this source tree.

## Backup and Restore

- Encrypted backup remains the default and still requires a passphrase of at least eight characters.
- The Backup & Restore panel has an explicit **Save backup without a password** checkbox. Selecting it produces an unencrypted JSON backup; the UI warns that it contains API credentials, cookies, and sign-in data. Restore accepts encrypted and unencrypted backups.
- External AI account partitions are recursively snapshotted. This covers Chromium's on-disk storage backends (including Local Storage, IndexedDB/LevelDB, Session Storage files, service-worker data, Cache Storage, and other regular files present in the partition), instead of relying on a brittle directory allowlist.
- Chromium's live `Partitions/<account>/Network/Cookies` SQLite database and its journal/WAL/SHM companions are not opened as ordinary files. Cookies are flushed and captured through Electron's `session.cookies.get()` API, avoiding the reported `EBUSY` lock error.
- The encrypted per-account session-cookie vault is included. Backup verifies copied profile files with SHA-256 and rechecks the profile catalog; a changing profile causes a bounded retry instead of a silently incomplete backup.
- `ai-bridge/` ZIP deliverables and `perf-events.csv` are included in the all-data backup and the managed reset lifecycle.
- Restore remains staged and is applied on app restart, preserving the prior data in a `pre-restore-*` directory if replacement fails.

### Cookie restore limitation

The Electron public cookie API available to this project does not provide a safe `partitionKey` argument for `cookies.set()`. Partitioned (CHIPS) cookies are therefore retained in the encrypted restore vault and are not downgraded to ordinary cookies. The app logs a warning and keeps the source record rather than weakening its site-isolation scope. Ordinary supported cookies are restored through the API. The browser's complete partition files are still captured, except the live cookie SQLite files that remain locked by Chromium.

## Lesson / Quiz Import

- Import freezes the active PDF path, filename, and current reader page when the user invokes the command.
- A previous export's page range is reused only if the currently active page belongs to that exact export range for the same PDF. Otherwise, the active page is the sole import target. This removes the stale-session fallback that could incorrectly select page 1 while the reader is on page 77.
- Quiz question `sourcePages` are normalized to the frozen active page when importing outside a matching multi-page export scope.
- The confirmation dialog listens for Enter at capture phase and explicitly confirms the pending import. Escape/Cancel still cancels it.

## Lesson / Quiz Export and Clipboard

- PDF pages are rendered sequentially, not in parallel, at a conservative 1400-pixel maximum dimension and JPEG quality 0.78. The renderer yields between pages to keep the app responsive and limit simultaneous canvas/GPU/RAM pressure.
- The ZIP writer streams entries to disk, stores already-compressed JPEG images without spending CPU on a redundant deflate pass, validates the package paths/sizes, writes a temporary file, and atomically installs the completed ZIP.
- The export ZIP remains in `<userData>/ai-bridge/lesson.zip` or `quiz.zip` even if clipboard transfer fails.
- Windows clipboard work runs in a reusable hidden PowerShell STA worker. It uses the native file-drop clipboard format, reads the file list back, and compares the normalized exact ZIP path before reporting success. Busy-clipboard failures are retried; an independent STA process is used as a fallback.
- The Electron IPC boundary now requires an explicit `true` verification result. Any false/ambiguous result follows the failure path, first attempts to open `ai-bridge` in Explorer, then tries Explorer's select-file action if opening the folder fails, and returns a truthful status to the UI. The ZIP is never discarded because the clipboard is busy.

## Verification performed in the build environment

- Targeted regression tests after the final clipboard/Explorer fallback assertions: **34 passed, 0 failed**.
- Full JavaScript suite after the changes: **377 tests, 374 passed, 3 failed**.
- The exact same three failing tests also fail against the user's original ZIP: the AI Assistant tab-layout source assertion and two orange-accent WCAG contrast assertions. The modified tree adds one new passing regression test; it introduces no new full-suite failures.
- New page-target helper compiled independently with strict TypeScript settings, and three routing cases passed (stale page 1 vs active page 77, matching multi-page export range, invalid-page fallback).
- Changed Electron JavaScript files passed `node --check`.

## Runtime validation not available in this environment

This workspace does not contain the project's `node_modules`, and the execution environment is not Windows. Therefore a complete Next/Electron production build and a real Windows Explorer/clipboard integration run could not be performed here. The Windows clipboard worker and failover were covered with deterministic mocked-process tests; the actual Windows clipboard interaction should be smoke-tested on the target PC after installing the project's locked dependencies.
