# MARGYN — Adaptive Maximized Startup Window Fix

## Finding

The user's screenshot shows the Windows caption control in its single-square **Maximize** state rather than the overlapping-square **Restore** state. This is consistent with the main app window being shown restored instead of maximized at startup.

The latest source still called `mainWindow.maximize()`, but it did so immediately after creating a hidden BrowserWindow and before Chromium emitted `ready-to-show`. It also imposed fixed `minWidth: 1440` and `minHeight: 900` while choosing fixed initial bounds of 1600×1000. Those minimums can exceed the usable work area on smaller laptops or displays with scaling/taskbars, preventing a clean fit. The startup window code was unchanged from the earlier fixed-source archive, so this was an existing fragile startup behavior, not a regression introduced by the audio prompt changes.

## Changes

- Added `electron/windowConfig.js`, a small pure helper that derives initial size and minimum size from the primary display's `workAreaSize`.
- Main-window initial dimensions are capped by the available work area.
- Minimum dimensions are capped at 1024×680 and never exceed the actual work-area width or height.
- Moved the maximize call into the `ready-to-show` callback and execute it immediately before `show()`.
- Added `tests/window-startup-size.test.js` covering 2560×1440, 1366×768, 1024×600 and 800×520 work areas, invalid metrics, and startup ordering.
- `electron-builder.yml` already packages `electron/**/*`, so the new helper is included in packaged builds.

## Verification

- New focused tests: **3/3 passed**.
- All plain JavaScript tests: **373 passed, 3 failed, 376 total**.
- The same 3 unrelated failures were reproduced on the original fixed-source archive: **364 passed, 3 failed, 367 total**. They are the pre-existing AI tab full-width assertion and two orange accent contrast assertions.
- Full `scripts/run-tests.js` / TypeScript test bundle could not run because `esbuild` is not installed in this source environment.
- A live Electron window and physical multi-monitor/laptop matrix were not available, so runtime visual confirmation remains to be performed after rebuilding on the user's machine.

## Files changed

- `electron/main.js`
- `electron/windowConfig.js` (new)
- `tests/window-startup-size.test.js` (new)
- `CHANGELOG.md`
