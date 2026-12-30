# MARGYN 8.4.0 — Persistence, Data Lifecycle, Import/Export & Security Review

Date: 2026-12-26  
Delivery: complete updated source project (`MG/` root). The archive intentionally excludes `node_modules`, live user databases, API keys, and built installers.

## Executive summary

This review focused on the reported failures around AI model preferences disappearing after navigation, database saves, opening pages, project/PDF import and export, data-folder creation, and the Settings > Reset Data action.

Several concrete risks were identified and changed in the source:

1. Concurrent AI settings writes could replace a recent model choice with a stale full-settings snapshot.
2. The independent AI SQLite database used one mutable `sql.js` connection but did not serialize unrelated concurrent transactions.
3. The `Delete Everything` action did not remove all MARGYN-managed AI/database state and could report a later cache-clearing failure after database files had already been deleted.
4. `.margyn` replacement on Windows could endanger the previous file if the OS refused a rename.
5. Project-file size validation was smaller than the configured maximum embedded-PDF size, potentially blocking larger otherwise-supported projects.
6. A failed write of the project encryption key could fall back to an ephemeral random key, which could make newly exported encrypted projects unreadable on a later launch.
7. Some storage failures in the independent AI database were recorded internally but were not surfaced through the application's existing save-error notification channel.

The source changes preserve the existing SQLite schema and settings record format. No destructive schema migration, database reset, or user-data modification was performed during this review.

## Changes made

### 1. AI settings and transaction durability

- Serialized settings updates through a single write queue.
- Changed ordinary UI settings updates to merge only fields actually changed into the latest stored snapshot.
- Merged provider/model maps and nested Lesson, Quiz, and persistence preferences without replacing unrelated values.
- Kept the full-snapshot save path available for explicit import/reset workflows.
- Serialized top-level AI database transactions so concurrent callers cannot accidentally share another caller's `BEGIN`/`ROLLBACK` boundary.
- Required transaction callbacks to be synchronous; an accidental asynchronous callback is rolled back rather than allowing other operations to interleave on the shared connection.
- On AI-database persistence failure, keep the database dirty and emit the existing `margyn-save-error` notification so the user sees that the data was not durably saved.

### 2. Core and AI database storage / recovery

- Added core database file validation, maximum file-size checks, atomic writes, and a rolling backup of the previous valid database.
- Refuse to treat a symlink, non-regular file, or over-limit core DB file as an empty database.
- Check SQLite integrity with `PRAGMA quick_check` before using a loaded database.
- Preserve damaged core/AI databases by quarantining them before attempting recovery.
- Restore the newest usable AI backup, fall back to the rolling `.bak` copy, and immediately persist recovered data as the new primary file.
- Added safe reset preparation: drain pending write/transaction queues, close database handles, and prevent debounced writers from recreating files during Reset Data.
- Kept the existing table layouts and schema version unchanged.

### 3. Canonical Windows data paths

Both SQLite stores use the exact same root returned by Electron's `app.getPath("userData")`; there are not separate competing Local and Roaming database copies.

For a standard Windows installation, Electron's `userData` directory is under the user's Roaming AppData area. In development, MARGYN deliberately uses a separate `margyn-dev` user-data directory so development data cannot contaminate production data.

The canonical paths are:

| Item | Location relative to `userData` |
|---|---|
| Core SQLite database | `margyn.db` |
| Core database backup | `margyn.db.bak` |
| Independent AI database | `margyn_ai.db` |
| AI database backup | `margyn_ai.db.bak` |
| AI timestamped backups | `ai-backups/` |
| Internal PDF library copies | `library/` |
| Current-document PDF cache | `active_document.pdf` |
| Provider API-key vault | `ai-key-vault.json` |
| Legacy provider credentials | `ai-credentials.json` |
| Project encryption key | `margyn.key` |

Startup now creates/validates the canonical root plus `library/` and `ai-backups/`. The SQLite files themselves are materialized by their respective database initialization/save paths. If the root cannot be prepared, the app now shows a storage error and exits instead of opening with an unusable storage layer. Electron's cache/session locations remain separate runtime paths and are not used as a second database store.

### 4. Reset Data behavior

The Settings > Reset Data workflow now coordinates both SQLite engines before file cleanup. It drains writes, closes both database handles, stops pending AI requests, clears AI in-memory caches, then clears Chromium-managed site storage/cache before removing durable app-managed data.

The managed reset removes:

- `margyn.db`, `margyn.db.bak`, related temporary/recovery/quarantine files;
- `margyn_ai.db`, `margyn_ai.db.bak`, timestamped AI backups, and related temporary/recovery/quarantine files;
- AI credential/key-vault files, AI policy, model-health state, and their temporary files;
- `library/`, `ai-backups/`, current active-PDF cache, and `last_dir.txt`;
- Chromium-managed local/session storage and cache for the application.

It preserves:

- `margyn.key` and its legacy copies, so previously exported encrypted `.margyn` projects remain readable;
- original PDFs and exported `.margyn` files outside MARGYN's managed `userData` directory;
- unrelated files that do not belong to MARGYN's managed data set.

Reset uses staged renames and does not traverse symlink targets outside the managed root. If Chromium storage/cache clearing fails, the durable SQLite files have not yet been removed. If Windows locks managed files during cleanup, the action reports failure and an interrupted reset stage is retried at next launch. The Settings confirmation copy now describes the actual scope of deletion.

**Reset Data is destructive by design.** It removes the API keys and saved application content. It should only be used after the user has exported/ backed up anything they intend to keep.

### 5. Project import/export and PDF persistence

- Added one shared `.margyn` reader/writer for both file-dialog import and open-from-path/double-click flows.
- Validate project JSON shape, field types, Base64 encoding, and the embedded PDF signature.
- Use atomic temporary-file replacement and preserve the previous project file if Windows refuses the initial rename.
- Increased the project-file size ceiling to 768 MB so the configured 512 MB embedded PDF limit can fit after Base64 expansion plus project metadata.
- Added a shared PDF file store for active-document cache, PDF import, and PDF export paths; check the PDF signature and size before accepting bytes; write through an atomic replacement path.
- File association dispatch now treats `.MARGYN` and `.PDF` extensions case-insensitively.
- Existing `pdf-lib` flattening/export generation, annotation drawing logic, page navigation, and toolbar component implementations were not redesigned in this review.

### 6. Project encryption-key handling

- Moved per-install project-key persistence into a focused tested store.
- New keys are generated once and stored atomically, encrypted with Electron `safeStorage` when available.
- Legacy plaintext 256-bit hex keys are accepted and upgraded to OS encryption when available.
- If an existing encrypted key cannot be unlocked, the original is preserved and the operation fails clearly. The app no longer silently generates a replacement key and accidentally makes earlier encrypted exports unreadable.
- If disk persistence of a new key fails, no temporary key is returned to the renderer.
- The renderer clears a rejected key-promise so a transient keychain/disk error can be retried after the underlying condition is fixed.

### 7. Security/runtime compatibility

- Retain the narrow `wasm-unsafe-eval` CSP permission required by `sql.js`; do not restore general `unsafe-eval`.
- Retain the production CSP verification guard.
- Retain OS-backed encryption for stored API-key secrets and existing Provider/Personal Key Magazine UX.
- No broad redesign of Chat, Lesson, Quiz, PDF reader, toolbar, or drawing UI was made.

## Verification actually performed

| Check | Result | Scope / limitation |
|---|---:|---|
| Direct Node JavaScript tests | **194 passed, 0 failed** | `node --test tests/*.test.js`; covers the available plain-JS tests, including lifecycle, AI DB file store/recovery, project/PDF file store, project-key handling, and persistence wiring. |
| Additional dependency-light TypeScript logic tests | **12 passed, 0 failed** | `ai-artifacts.test.ts` and `chat-title.test.ts` transpiled with the global TypeScript compiler and run through Node; this does not execute the full TypeScript suite. |
| JavaScript syntax | **58 files, 0 errors** | `node --check` across Electron, scripts, and JavaScript tests. |
| TypeScript/TSX syntax transpilation | **115 files, 0 syntax diagnostics** | Global TypeScript `transpileModule`; syntax only, not semantic type-check. |
| Lockfile registry verification | **Passed** | All 853 package tarball URLs use `https://registry.npmjs.org`; locked TypeScript version and npm allow-remote security defaults checked. |
| Source inventory | **200 files; 56,972 lines** | Counted by the project's `scripts/count-lines.js`; inventory is not proof every line was manually verified. |
| ZIP archive integrity | **Passed** | `unzip -t` reported no errors in compressed data; final archive includes the full `MG/` source tree and report. |

## Not verified in this environment

The supplied archive does not contain `node_modules`. The full project test runner (`npm test`) cannot start because `esbuild` is absent. `npm run typecheck` cannot complete because runtime/type dependencies such as React, Next.js, `sql.js`, Drizzle, and PDF packages are absent. Dependency installation was unavailable because npm registry DNS resolution failed in this environment.

The following checks were therefore **not run** and must not be interpreted as passing:

- Full bundled test runner, including TypeScript tests that require `esbuild` and `sql.js`.
- Semantic TypeScript type-check (`tsc --noEmit`).
- Actual SQLite engine/runtime integration with the installed `sql.js` package.
- Next.js production build and CSP validation against generated output.
- Electron runtime launch and Windows installer packaging.
- Real UI interaction across Chat, Lesson, Quiz, PDF annotations, every toolbar, keyboard shortcuts, and import/export dialogs.
- End-to-end reset on a real Windows profile with existing Local/Roaming app data and OS file locks.

The 194 passing tests are the available directly executable JavaScript tests; they are not equivalent to a full app integration suite. A 100% functional guarantee cannot be established without the missing dependencies and running the actual Windows desktop build.

## Data-safety notes

- No live user database, API key, or user profile was available to this review; none was modified.
- No `DROP TABLE`, schema reset, or destructive migration was introduced.
- Preserve the existing installed app data and take a backup before replacing the installed build.
- Do not use Reset Data unless all MARGYN-managed saved content and API-key configuration may be deleted. Export any projects or PDFs that must be kept first.
- Keep the original ZIP as a separate rollback point.

## Review scope

The complete source inventory was counted (202 files / 57,159 lines). Deeper logic review and changes concentrated on database lifecycle/recovery, durable AI settings, transaction ordering, storage paths, Reset Data, project/PDF import/export, and project encryption-key handling because those paths align with the user's reported failures. Unrelated reader/toolbar UI code was preserved rather than rewritten; without the real Electron/Next.js dependencies, its interactive behavior could not be manually certified in this environment.
