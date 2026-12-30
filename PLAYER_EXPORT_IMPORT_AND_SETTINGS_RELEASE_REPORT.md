# MARGYN 10.2.6 — Player AI Bridge, shortcuts and Settings release report

**Release candidate:** 10.2.6  
**Scope:** Player audio Export/Import workflow, editable shortcuts, AI Assistant status messages, Global Settings arrangement, and final regression fixes.

## 1. Player Audio ZIP Export

- `Ctrl+U` is the default Player Audio Lesson ZIP export shortcut.
- `exportPlayerAudio` is part of the same persisted and editable Keyboard Shortcuts model as Lesson and Quiz. The current binding is synchronized to Electron's main process and all embedded External AI `WebContentsView` instances.
- Electron intercepts the configured binding at `before-input-event`, calls `preventDefault()` before Chromium can process its own Ctrl+U shortcut, and forwards one non-repeat action to the renderer. The same binding is handled in the renderer for non-native web surfaces.
- Export now uses the dedicated `ai:bridge-save-player-audio-package` IPC route; the generic AI Bridge endpoint remains as a compatibility retry for updated renderers paired with a newer generic bridge.
- The Main-process writer stores `player-audio.zip` at `<userData>/ai-bridge/player-audio.zip`. Lesson and Quiz use the same `saveBridgePackage()` writer and the same parent directory (`<userData>/ai-bridge`), so no folder-selection dialog is involved.
- After writing the ZIP atomically, Electron copies a Windows file reference to the operating-system file clipboard. It does not open Explorer or invoke a Save As dialog.
- Removed the browser Blob-download fallback: a browser-only `npm run dev` process cannot write into Electron's `userData` directory or copy a Windows file reference. It now shows an explicit message instructing the developer to launch the desktop Dev runtime with `npm run desktop`. This prevents the previous unexpected Save As dialog. The full workflow is available in Electron Dev and the packaged desktop app.

## 2. Player Audio Import

- `Ctrl+Shift+U` is the default import-from-file-clipboard shortcut and is visible in Keyboard Shortcuts.
- Both Player shortcut bindings can be edited and persisted in Settings; duplicate shortcuts remain rejected by the common shortcut editor.
- Import-by-file-picker remains available from the Player. In Electron, clipboard import uses the native Windows file clipboard and imports exactly one selected audio file.
- Import, Replace, Delete, and Export messages are dispatched as `margyn-ai-notify` events. `AiPanelHost` queues notices until its lazy AI panel mounts, opens the panel when needed, and displays the shared footer toast without changing the currently selected Lesson, Quiz, or External AI tab.

## 3. Global Settings

- `Backup & Restore` now appears immediately before `About MARGYN`; About is the last Settings section.
- The Danger Zone reset row uses a two-column grid with a fixed-width Reset Data control and a constrained text column, preventing the description from pushing the action button out of view.
- The title bar, Help Center and Settings/About read the app version from `package.json`, eliminating the stale hard-coded version display.
- `package.json`, `package-lock.json`, and the root lockfile package entry agree on version `10.2.6`.

## 4. Historic test failures

The eight recurring baseline assertions were stale expectations against the current architecture (shared AI modal layer instead of direct modal portal, adaptive tab-density layout instead of a fixed breakpoint, typed storage confirmation instead of `window.confirm`, and External AI readiness fixtures that did not mark the splash/startup surface as ready). Those assertions and fixtures have been corrected to validate the current implementation rather than weakened or skipped. The associated regression suite now passes.

## 5. Verification results

| Check | Result |
|---|---:|
| Dependency-free Node regression suite | **328 / 328 passed** |
| Player shortcut / shared-folder export / AI Assistant toast / Settings tests | **6 / 6 passed** |
| TypeScript/TSX syntax transpilation | **135 files, 0 syntax diagnostics** |
| Electron JS syntax (`main`, `preload`, AI IPC, External AI browser, project audio store) | **Passed** |
| Lockfile registry and package consistency check | **Passed (855 npm registry URLs)** |
| Package version agreement | **10.2.6 in package + lockfile + root package entry** |
| Full `npm test` including esbuild-bundled TypeScript tests | **Not runnable in this workspace: `esbuild` is absent from the incomplete `node_modules` tree** |
| TypeScript semantic typecheck / Next production build | **Not run: full locked dependency installation unavailable** |
| Live Electron / Windows file-clipboard / packaged EXE smoke test | **Not run in this environment** |

## 6. Developer run instructions

For the complete native workflow during development, launch the desktop application:

```bash
npm run desktop
```

Running only the browser Next.js server (`npm run dev`) does not expose Electron's `userData` folder or Windows file clipboard. Player ZIP export therefore reports this limitation rather than opening a Save As dialog. In the packaged Windows application, the native Bridge route is used automatically.

## 7. Release caveat

This ZIP is a complete source package, not a Windows installer. Automated source-level regression and syntax checks pass, but a full dependency-backed test run, Next/Electron production build, and live Windows clipboard test must still be performed on the release machine before publishing the EXE.
