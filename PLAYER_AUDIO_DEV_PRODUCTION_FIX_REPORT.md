# Player Audio development and production compatibility — v10.2.3

## Problems reproduced from the supplied screenshots

1. The Player renderer depended unconditionally on Electron preload methods for audio import and metadata. When the current dev renderer was loaded without the matching preload API, Import showed that the feature was desktop-only instead of offering a browser file picker.
2. Player ZIP export sent `kind: "player-audio"` through the generic AI Bridge IPC endpoint. A running Electron main process with an older `lesson`/`quiz` allow-list rejected the request with `Invalid AI Bridge package type`.

## Changes

- Added browser-development audio persistence in IndexedDB, keyed by SHA-256 project identity and page number. It validates extension, size and basic container signature, enforces one audio track per page with IndexedDB `add()`, and returns object URLs for playback.
- Added a browser file input fallback when the native Electron file dialog API is unavailable. The Ctrl+Shift+U browser fallback tries the asynchronous Clipboard API and directs users to the Import audio picker when the browser does not expose a copied audio file.
- Browser playback state now retains only metadata and an object URL; it no longer keeps the entire IndexedDB Blob in React state, avoiding an unnecessary long-lived reference to potentially large audio files.
- Added a dependency-free browser ZIP writer. It preserves UTF-8 nested file names, binary base64 image data and CRC32 integrity, uses stored entries to avoid extra CPU compression, and validates paths/duplicate names/size limits. Browser-only development downloads the generated ZIP.
- Added a dedicated `ai:bridge-save-player-audio-package` IPC handler and preload method. The package type is fixed in the main process, so the Player renderer no longer relies on a generic type allow-list.
- Kept compatibility with older development preload/main combinations: when the dedicated route is not yet available, the renderer falls back to the generic route and then to a browser ZIP download if the old handler rejects `player-audio` or is not registered.
- Retained generic AI Bridge compatibility for Lesson and Quiz and left the desktop `userData/project-audio` store/streaming playback path intact.

## Run-mode behavior

| Mode | Import | Audio storage | ZIP export |
|---|---|---|---|
| `npm run desktop` / `npm run electron:dev` with current source | Native Electron file dialog and Ctrl+Shift+U file-clipboard import | `userData/project-audio/<project>/<page>` | Native ZIP saved under `userData/ai-bridge` and copied as a Windows file reference |
| Browser-only `npm run dev` | Browser file picker; Ctrl+Shift+U attempts browser Clipboard API | IndexedDB, scoped by project identity and page | Browser-generated ZIP download; attach the downloaded ZIP manually |
| Installed Electron `.exe` built from this source | Native Electron file dialog and OS file clipboard | `userData/project-audio/<project>/<page>` | Dedicated main-process IPC route and Windows file clipboard |

A browser tab cannot write a Windows Explorer file reference to the operating-system file clipboard. In browser-only development the ZIP is therefore downloaded, and an audio file can be selected using Import audio if the browser does not expose the Explorer file clipboard through its Clipboard API.

## Validation performed

- `node --check` passed for `electron/main.js`, `electron/preload.js` and `electron/ai/ipc.js`.
- TypeScript strict no-emit check passed for the new browser IndexedDB and ZIP helper modules.
- TypeScript transpile/syntax checks passed for the changed Player TSX and helper modules.
- Focused Player tests passed: **11/11**, including the new real IPC tests that save a ZIP to the AI Bridge userData path and reject an untrusted renderer.
- Browser ZIP writer was transpiled and exercised; Python's ZIP reader verified the created archive (`testzip()` returned no errors) and confirmed nested paths, UTF-8 content and binary image bytes.
- Full JavaScript test suite: **301 passed, 8 failed out of 309**. Running the same suite against the immediately preceding baseline source produced **291 passed, 8 failed out of 299**. The same eight pre-existing failures occur by the same test names in both runs; the current change adds ten passing tests and introduces no additional failing test.

## Environment limitation and rollout instructions

The source workspace does not include `node_modules`; therefore the full Next.js build, project-wide TypeScript check, Electron runtime launch and Windows installer build could not be executed here. The source is updated for browser-only development, Electron development and the installed Electron build, but a real Windows `.exe` build and device-level smoke test remain to be run on a machine with the dependencies installed.

After replacing the source, completely stop and restart the Electron development process (`npm run desktop`). Hot reload refreshes the renderer but does not reload the Electron main/preload scripts, which is why the main and preload changes are not activated by a renderer-only refresh. To test the installed application, build a fresh installer from this source; an already-installed older `.exe` cannot acquire updated main/preload handlers from a source-only change.
