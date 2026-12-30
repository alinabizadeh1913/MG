# MARGYN 8.4.0 — Release Profile, Reset Preservation & Data Lifecycle Review

## Executive summary

This update addresses two related causes of the difference between `npm run desktop` and an installed Windows build:

1. Development and packaged builds deliberately use different runtime origins and different Electron `userData` profiles.
2. The packaged static build had a missing PDF.js worker asset in its release preparation path. The earlier installed build shown in the user's screenshot also had a stale CSP that blocked the WebAssembly required by `sql.js`.

The source now prepares the SQL.js WebAssembly file and PDF.js worker for both development and production builds, and release verification blocks packaging when required assets or the narrow WebAssembly CSP permission are missing.

The Reset Data implementation preserves `.margyn` project exports, including files stored inside MARGYN-managed folders, and retains the project-encryption key. It removes MARGYN's databases and app-managed working data.

## Why Dev could work while the installed application failed

The runtime selection is explicit in `electron/runtimeMode.js` and `electron/main.js`:

- Development is selected only when Electron is unpackaged and `NODE_ENV=development`.
- Development assigns Electron `userData` to `<Electron appData>/margyn-dev`.
- The packaged application uses Electron's normal `userData` path derived from the app name. On Windows this is under the user's Roaming AppData location (the exact folder is returned by Electron at runtime).
- Development loads the Next.js dev server at `http://127.0.0.1:3000`.
- Packaged mode loads the static export at `app://bundle/index.html` and uses the production CSP.

Consequences:

- Dev does not exercise the same database files as the installed app. A healthy Dev database does not prove that the installed profile's older database is healthy.
- Dev serves assets through Next.js, while the installed app depends on the generated `out/` package and the custom `app://` protocol.
- Production CSP is intentionally stricter. The SQL.js WebAssembly runtime needs the narrow `wasm-unsafe-eval` permission; general `unsafe-eval` is not restored.
- The previous packaging path did not ensure `pdf.worker.min.mjs` was copied from the locked `pdfjs-dist` package into the static export. That could break PDF rendering/processing only in the packaged app.

The new source includes runtime storage diagnostics through `electronAPI.getStorageInfo()`, which reports the active `userData` path, runtime mode, packaged flag, database file sizes/timestamps, and packaged WASM presence. This is diagnostic information; it does not migrate or overwrite existing user data.

## Data paths

Both SQLite stores are rooted in the active Electron `userData` directory:

- `margyn.db` — core application database.
- `margyn_ai.db` — independent AI database.
- `margyn.db.bak` and `margyn_ai.db.bak` — rolling database backups where present.
- `ai-backups/` — timestamped AI database recovery backups.
- `library/` — MARGYN-managed local document/library copies.
- `active_document.pdf` — active PDF cache.
- `ai-key-vault.json` and related provider files — provider credentials/policy data.
- `margyn.key` — project-file encryption key protected with Electron OS secure storage where available.

`userData` is the canonical database root; the app does not intentionally maintain a second competing SQLite database under Local AppData. Chromium cache/session paths are separate Electron paths and are not the SQLite database root.

## Reset Data semantics

The Reset Data flow is designed to:

- Stop/prepare both database engines before removing database files, avoiding debounced writes recreating data during reset.
- Clear Chromium-managed site storage/cache and renderer local/session storage.
- Remove MARGYN-managed core/AI databases, database backups, provider credentials/settings, active PDF cache, library cache files, and AI recovery backups.
- Recreate the managed `library/` and `ai-backups/` directories after reset.
- Preserve `margyn.key` and legacy project-key files so existing encrypted project exports remain readable on the same OS user profile.
- Preserve `.margyn` files case-insensitively at the `userData` root and at any depth inside `library/` and `ai-backups/`.
- Never traverse symlinks when cleaning managed folders.
- Never delete original PDFs or `.margyn` exports located outside `userData`.

The reset is destructive for app-managed databases and preferences and is not reversible. Users should export/backup any app data they need before invoking it. Normal app upgrades do not require Reset Data.

## What an exported `.margyn` project contains

The project export contains the document/PDF payload (when applicable), page/session data, drawings, notes, and encrypted AI project data when enabled.

`AI > Data > Include AI data in project exports` defaults to enabled. When enabled at export time, saved lessons/quizzes/results, their questions and attempts, associated conversations, and project-linked chats are included. Temporary/non-persisted AI items are not exported. If the user turns this option off, AI data is intentionally omitted from the `.margyn` file; therefore this option must remain enabled when they expect those AI records to travel with the project.

On import:

- Project payload fields and embedded PDFs are validated before database changes.
- Encrypted project data is decrypted before the database import begins.
- AI result/question/attempt/conversation records and project chats are inserted in one AI database transaction.
- Imported chats are re-homed to the destination project's path/workspace rather than retaining the source computer's old absolute file path.
- Existing IDs are skipped to avoid duplicate imports.
- A forced AI database flush now rejects on disk-write failure instead of silently reporting success.

## Production packaging fixes in this source

- `postinstall`, `build`, `electron:dev`, and Windows/macOS Electron build scripts copy `sql-wasm.wasm` and `pdf.worker.min.mjs` from the locked installed dependencies into `public/` before Next.js builds.
- The PDF.js worker copier fails the command if the dependency asset is missing or unexpectedly small.
- Production package-layout verification requires `out/index.html`, `out/sql-wasm.wasm`, `out/pdf.worker.min.mjs`, Electron main/preload files, and required builder includes.
- The production CSP verifier requires `wasm-unsafe-eval` for SQL.js and rejects general `unsafe-eval`.
- The release pipeline runs the locked TypeScript compiler before starting the production build and blocks the Installer when TypeScript validation fails.

## Tests and verification actually completed in this environment

- Direct JavaScript suite: **199 passed, 0 failed** using `node --test tests/*.test.js`.
- JavaScript syntax: `node --check` passed for JavaScript files under `electron/`, `scripts/`, and `tests/`.
- TypeScript/TSX syntax-only transpilation: **115 files, 0 syntax diagnostics**. This is not a full type check.
- Lockfile registry verification: **853 package tarball URLs** point to `https://registry.npmjs.org`; the locked TypeScript version is present and npm remote-package security defaults remain unchanged.
- Reset tests cover preservation of `.margyn` files at root and nested in managed folders, preservation of the project key and external original PDF, and removal of managed databases/cache files.
- Package-layout/CSP tests cover rejection of a stale CSP, general `unsafe-eval`, missing SQL.js WASM, and missing PDF.js worker.

## Verification not completed here

This ZIP does not include `node_modules`. The package registry could not be reached from this environment, so dependencies could not be installed.

- `npm test` could not start because `esbuild` is absent; the TypeScript/TSX test suite (including runtime SQLite tests) therefore was not executed here.
- Full `npm run typecheck` could not be completed without installed React, Drizzle, sql.js, PDF.js and Node type dependencies.
- Next.js production build, Electron packaging, Windows NSIS Installer generation, and real packaged-app runtime tests were not run.
- A real Windows machine's `%APPDATA%` database profile and actual installed `.exe` were not available for inspection.

Therefore this source has meaningful code and regression-test changes, but it is not represented as a runtime-certified or release-approved Installer. The exact installed machine's database/profile state must be verified by building and running this source with the project's locked dependencies.

## Safe local release procedure

1. Back up the current project source and the installed application's MARGYN `userData` directory before changing anything.
2. Extract this ZIP over a separate working copy of the source. Keep the locally installed `node_modules`; this ZIP intentionally does not include it.
3. Run `npm ci` only if a fresh deterministic dependency installation is desired and the network is available. If retaining the existing compatible `node_modules`, run the project release script directly.
4. Run `npm run desktop:win`. This performs lockfile verification, clean, full TypeScript type check, production Next.js build, CSP and package-layout verification, then Electron Builder.
5. Do not install the new release if any gate fails. Preserve the existing installed version and userData until the build succeeds.
6. Install the newly generated Setup only after the release pipeline exits successfully. Do not run Reset Data as a first troubleshooting step; first check the installed app's `getStorageInfo()` diagnostics and database recovery messages.
7. Verify the app against the existing production userData without deleting it. Only use Reset Data when intentionally starting fresh after exporting all app data that should be kept.

## Final status

The source has been updated to better align Dev and packaged asset preparation, protect exported project files from Reset Data, preserve project encryption material, make project AI import more consistent, and make forced persistence failures visible. It still requires a successful local type check, production build, Installer build and packaged runtime verification before it can be called release-approved.


## TypeScript release-gate correction (2026-12-26)

The first real Windows release attempt exposed four TypeScript errors in `AiSettingsView.tsx`. The UI intentionally sends partial nested updates, while the public update method was typed as a shallow `Partial<AiSettings>`. The runtime database layer already deep-merges these nested patches, so the public type was inconsistent with the implemented behavior.

- Introduced `AiSettingsPatch` to express partial updates for `lessonDefaults`, `quizDefaults`, and `persistence`, including partial `difficultyDistribution` and `overrides`.
- Updated `AiSettingsView`'s context-facing contract, `AiPanel`, and the `updateAiSettings` database method to use that type.
- Kept the merge semantics: each nested patch merges with the latest database snapshot; difficulty counts merge by key and are not replaced with an incomplete object.
- No `any`, `@ts-ignore`, `skipLibCheck` change, or compiler relaxation was added to suppress the reported errors.

Validation after this correction:
- `node --test tests/*.test.js`: **199 passed, 0 failed**.
- Targeted strict TypeScript contract test covering the four reported call shapes plus compatibility with `Partial<AiSettings>`: **passed** using the globally available TypeScript compiler.
- The full repository `tsc --noEmit` cannot be meaningfully completed in this extracted environment because `node_modules` is absent (missing React, Next.js, sql.js, Drizzle, PDF.js, Node and other package declarations). The reported four diagnostics no longer appear in the compiler output; this is not a substitute for rerunning `npm run desktop:win` on the user's fully installed Windows workspace.
