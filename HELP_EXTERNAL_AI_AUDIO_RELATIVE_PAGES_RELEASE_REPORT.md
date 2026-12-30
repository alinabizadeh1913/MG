# MARGYN 10.2.11 — Help, External AI, Audio Lesson and Relative Page Selection Release Report

## Delivered changes

### 1. Help Center: theme and performance
- The modal backdrop now consumes the app's active `--nm-deep` design token. Light mode uses the light canvas and Dark mode uses the dark canvas.
- The smallest guide text was raised by about 1 px, without enlarging large headings or changing the information hierarchy.
- Removed costly blur/backdrop-filter and decorative glow layers. Only the active slide's visual preview is mounted, and the preview container no longer remounts on every slide. This reduces unnecessary paint, compositing and React work while the Help Center is open.

### 2. External AI right-click menu
- Right-click inside the native External AI page is routed into MARGYN's theme/accent-aware context-menu surface; Electron's native menu is suppressed while the HTML menu is visible.
- Actions include Back, Forward, Reload, edit operations when inside an editable field, Copy selected text, Copy link address, Open link in new tab, Duplicate tab and Close tab.
- Duplicate and open-link tabs pass the current URL through the Main process. The Main process continues to reject anything outside the provider's allowed public HTTPS domains.
- Browser presentation is improved by removing the Electron product token from the default User-Agent, retaining Electron's actual bundled Chromium version, setting 100% zoom, and using a white browser-default canvas behind transparent web content. Sandbox, context isolation and web security remain enabled.
- A separate Chrome browser and Electron do not necessarily run the same Chromium build or client-hint set; exact pixel parity cannot be promised. The app does not spoof a fictitious Chrome build or weaken its security boundaries to chase parity.

### 3. Lesson and Quiz relative page ranges
- The shared Source Picker has a `Relative to this page` range mode.
- Enter offsets such as `-2` and `+3`; MARGYN resolves the range around the Reader's current page, clamps to actual PDF bounds, rejects reversed/empty/invalid ranges, and limits a generation to 400 pages.
- The selected mode and offsets are persisted per PDF path. Pasted text is intentionally not written to localStorage.
- Lesson and Quiz use the same resolver. Generation and AI Bridge receive the resolved absolute PDF page numbers.

### 4. Audio export uses Lesson context only
- Player export accepts the latest `kind: "lesson"` context for the currently open PDF. Quiz context events are ignored.
- The ZIP context includes the Lesson learner name, output language, teaching style, depth, response length and resolved page list.
- The specialized prompt inside the ZIP is always rendered from the built-in Adaptive Private Mentor template. The normal Lesson prompt/template and normal Lesson generation behavior are unchanged.
- Audio-specific instructions require a complete spoken teaching script followed by synthesis of exactly that script, an adult male professor-style voice, natural pauses and pronunciation, and no transcript/text in the final answer.
- A strict selected-language lock is emphasized. In Persian mode, all mathematical and scientific notation is verbalized in fluent Persian; English terminology, variable names, unit names, acronyms and code-switching are forbidden. Other selected languages receive equivalent single-language rules.
- A single selected page requests one playable audio file. Multiple selected pages request one ZIP with one independent, zero-padded audio file per selected PDF page. Every selected page contributes both extracted text and a rendered image to the package.

## Verification results

| Check | Result |
|---|---:|
| Complete `tests/*.test.js` run | **345 / 345 passed** |
| TS/TSX syntax transpilation | **136 files, 0 syntax diagnostics** |
| Electron / scripts / test JS `node --check` | Passed |
| npm lockfile registry validation | Passed (855 resolved URLs) |
| ZIP archive integrity | Verified with `unzip -t` |

### Checks not run

- Full `npm run typecheck` and the `npm run desktop:win` release pipeline were not run because this working directory has no `node_modules`. An offline `npm ci --ignore-scripts --offline` attempt stopped at `ENOTCACHED` for a package not in the local npm cache. Therefore this report does not claim a clean full typecheck or a successful Windows installer build.
- A live Electron/Windows session and live third-party AI provider rendering were not available in this environment. The right-click integration and native view lifecycle are covered by the repository's Node regression tests, but a visual check on the target Windows installation is still needed.

## Version and archive

- App version: `10.2.11`
- `package.json` and the root package metadata in `package-lock.json` match.
- The ZIP is built with project files at the archive root (no nested version directory). It preserves the full source structure, assets, scripts, tests and historical reports. `node_modules`, generated build output and local caches are not bundled.
