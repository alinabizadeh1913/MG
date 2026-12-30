## 10.6.0 — AI Bridge page targeting, verified ZIP delivery, and low-footprint export (December 2026)

- Fixed stale Lesson/Quiz export-session routing: imports now freeze the current PDF page at invocation and reuse an older multi-page selection only when it contains that active page.
- Reduced export peak load by rendering one PDF page at a time at 1400 px / JPEG 0.78, yielding between pages, and releasing duplicate image references before IPC transfer.
- Hardened file clipboard delivery with an STA worker, native file-drop read-back verification, retries, an independent fallback process, and an Explorer folder/file reveal fallback when copying is not verified.
- Included completed `ai-bridge` ZIP packages and `perf-events.csv` in all-data backup/restore and managed reset.

## 10.6.0 — Backup lock recovery, optional password-free export, and Enter-to-confirm import (December 2026)

- Fixed Windows backup failures caused by Chromium keeping each account's `Network/Cookies` SQLite database open. Cookie objects are now snapshotted through Electron's session API while the remaining persistent site-storage files continue to be copied recursively.
- Added the per-account OS-protected session-cookie vault to the backup contents.
- Added an explicit optional password-free export checkbox. Encrypted backups remain the default; the UI warns that password-free files expose API keys, cookies and sign-in data. Both formats can be restored.
- Lesson and Quiz import confirmation dialogs now accept Enter as the confirmation action.

## 10.6.0 — Windows TypeScript typecheck repair (December 2026)

- Wrapped Study Visibility modal close actions in zero-argument callbacks so React MouseEvents are not passed into the optional boolean `force` parameter.
- Copied the PBKDF2 salt into an owned `ArrayBuffer` before calling Web Crypto `deriveBits`, satisfying `BufferSource` typing for modern TypeScript typed-array generics without changing the stored password-record format.
- Added regression assertions for both callback wiring and the Web Crypto salt buffer contract.


## 10.6.0 — Discipline-adaptive Player Audio teaching (December 2026)

- Extended Audio Export beyond math/code-focused guidance. The prompt now infers the actual subject from each selected page and adapts teaching for languages/linguistics, biology and life sciences, natural sciences, computer science/operating systems/engineering, history and social sciences, geography/environment, economics/business/accounting/law, literature/philosophy/arts, practical procedures, and mixed or unfamiliar subjects.
- Added a strict distinction between the selected explanatory language and the language being studied. When an English (or other language) word, phrase, grammar form, pronunciation contrast or short sentence is itself lesson content, the exact target-language example must be preserved and spoken accurately, then explained in the selected language. This overrides inherited blanket no-code-switching rules only for the exact learning example; it does not permit casual foreign-language filler.
- Added regression tests for discipline adaptation, non-math/non-code subjects, exact target-language examples, and the language-learning precedence rule.


## Offline External AI brand icons

- Added `public/ai-icons` to the source bundle with 90 local light/dark SVG fallbacks covering all 38 External AI services (plus internal provider aliases).
- Updated External AI brand slugs to select each service's identity mark (for example Claude, Gemini, Grok, Copilot, and Kimi).
- `BrandIcon` now follows the app's `data-mode` and prefers locally copied Lobe static SVG assets before the bundled fallback; no runtime CDN requests are introduced.
- Added brand asset manifest and regression coverage for both themes and renderer/Electron catalogue parity.

## 10.6.0 — Player Audio conceptual teaching correction (December 2026)

- Replaced the Audio Export prompt's exhaustive narration rules with a concept-first teaching method. The model must understand each selected page first, then teach its central idea and the one to three essential supporting concepts rather than reading the page line by line.
- Mathematical expressions are explained through meaning, variable roles, relationships, decisive reasoning and results. Symbol-by-symbol formula narration and unnecessary arithmetic recitation are prohibited.
- Code is explained through purpose, logical blocks, data relationships and outcomes. Reading code lines, comments, identifiers and punctuation aloud is prohibited.
- Persian explanatory narration uses fluent Persian and avoids unnecessary English technical terms, acronyms, variable names, Latin letter names and code. Exact foreign-language examples that are themselves the subject of a language lesson are preserved and spoken as required learning content.
- The delivery tone is a mature, approachable university professor, not childish, theatrical or over-familiar. Per-page duration targets follow the Lesson length setting: short 45–75 seconds, medium 75–120 seconds and long 120–180 seconds.
- The audio-specific prompt overrides visual Lesson formatting rules without changing the ordinary saved Lesson template, selected pages, one-recording-per-page behaviour, audio storage or playback.

## 10.6.0 — External AI backup safety and storage controls (December 2026)

- Backups are always encrypted; the unencrypted export option was removed. Older unencrypted backups still restore.
- External AI pages opened during an export wait until it ends; clear, delete and reset are refused meanwhile.
- Export retries, then fails, if website files change while being copied.
- AI Assistant settings show each account's approximate storage and can clear all accounts' website data while keeping the accounts.
- Accounts with site storage but no cookies can now be cleared.
- Uninstall explicitly keeps app data. The assistant now reports the correct version.
- Optional CPU/memory log: set `MARGYN_PERF_LOG=1`.

## 10.2.11 — Help performance, External AI browser parity, audio language lock, and relative Lesson/Quiz pages (December 2026)

### Help Center
- The full-screen Help backdrop now uses the active `--nm-deep` theme token, so Light mode stays light and Dark mode stays dark instead of forcing a black overlay.
- Increased the smallest Help labels and supporting text by approximately 1 px while preserving the original hierarchy for headings and body content.
- Reduced Help rendering overhead: removed large blur layers and repeated backdrop filtering, removed decorative GPU-heavy glow orbs, and render only the active chapter preview without remounting the preview container on every step.

### External AI browser experience
- External AI website tabs now remove Electron's product token from the default User-Agent while retaining the actual Chromium version bundled with Electron; no fictitious Chrome version is advertised.
- External AI pages use a browser-like 100% zoom and a white browser-default canvas behind transparent page regions. Existing sandbox, context isolation, HTTPS allow-list and web-security controls remain enabled.
- Extended the themed MARGYN right-click menu with **Open link in new tab**. Existing Back, Forward, Reload, editing actions, Copy link/text, Duplicate tab and Close tab actions remain available. Link navigation is still validated in the Main process against the active provider's trusted HTTPS allow-list.

### Lesson, Quiz and relative page selection
- Added a shared **Relative to this page** range mode to the Lesson and Quiz source picker. Users enter offsets such as `-2` and `+3`; MARGYN resolves them to real 1-based PDF page numbers without requiring the user to know the page number.
- Relative ranges are bounded by the current document, validated, capped at 400 pages per generation, and persisted independently for each PDF using its file path. Pasted source text is not stored in localStorage.
- Lesson and Quiz generation continue to use the same shared resolver; AI Bridge context includes the resolved PDF page numbers.

### Page Audio Lesson export
- Player audio export now reads the most recent Lesson workspace context for the current PDF only: learner name, selected output language, teaching style, depth, response length and resolved page selection. Quiz context/settings are ignored.
- The ZIP includes the fixed built-in Adaptive Private Mentor prompt rendered for the Lesson learner/settings, with a separate audio-first adaptation. The normal Lesson prompt/template itself is not changed.
- Strengthened the spoken-language lock. For Persian, the script and voice must remain entirely in fluent Persian, including mathematical operators, equations, quantities, units, variables, subscripts, powers, roots and fractions; foreign technical terms must be explained in Persian rather than spoken in English. Equivalent single-language rules apply to other selected languages.
- The prompt directs the AI to teach as a knowledgeable professor, prepare a complete spoken script internally, synthesize that exact script, use one refined adult male voice, and return no transcript or additional text.
- One selected PDF page requests exactly one audio file. Multiple selected pages request one ZIP containing a separate, zero-padded audio file for each page, in ascending PDF order. Captured images and extracted text are included for every selected page.

### Verification
- Full dependency-free Node regression suite: **345 passed / 345 total**.
- Targeted Help, relative-page, Player audio, AI Bridge and External AI suites pass as part of the full suite.
- Syntax transpilation: **136 TS/TSX files, zero syntax diagnostics** using the globally available TypeScript 5.8.3 compiler API.
- `node --check` passes for Electron, scripts and test JavaScript files.
- npm lockfile registry validation passes; all 855 resolved package URLs use `https://registry.npmjs.org/`.
- Full dependency-backed `npm run typecheck`, Next.js build, Electron runtime test and Windows installer pipeline could not be run here. `node_modules` is absent and an offline clean install stops with `ENOTCACHED`; no successful typecheck or Windows EXE build is claimed.
- Browser rendering is brought closer to the ordinary browser by removing Electron's User-Agent token and preserving the real bundled Chromium version. Pixel-identical behavior to a separate Chrome installation cannot be guaranteed because the Chrome and Electron Chromium builds, client hints, OS integration and responsive viewport may differ.

## 10.2.10 — Final TypeScript release-gate and workspace cleanup (December 2026)

### Fixed
- Rebuilt the AI UI test context stub from a single, fully typed `AiCtxValue` baseline. The required `acquireDoc`, `scopeFor`, and `canSave` members are present exactly once; partial overrides are applied only when their values are defined, so `undefined` cannot erase required context methods.
- Removed the duplicate `acquireDoc` property that caused `TS1117` and fixed the `scopeFor` incompatibility that caused `TS2322` in the Windows release pipeline.
- Updated the TypeScript workspace exclusions for old extracted version folders (`MARGYN_v*/**` and `margyn_v*/**`). This prevents archived nested copies from being compiled alongside the active root source and eliminates duplicate diagnostics after updating from a ZIP extracted into an existing project folder.
- Changed the source archive layout to place project files directly at the ZIP root, rather than wrapping them in another `MARGYN_v10_x_y/` directory.
- Bumped `package.json` and `package-lock.json` consistently to `10.2.10`.

### Verification
- Direct Node test suite: **335 passed / 335 total**.
- npm lockfile registry and manifest consistency check: passed; all 855 resolved package URLs use the canonical npm registry.
- TypeScript/TSX syntax transpilation and Electron JavaScript syntax checks: passed.
- TypeScript project file inclusion was checked to ensure legacy version folders are excluded while the active `tests/` folder remains included.
- The full dependency-backed `npm run typecheck` and `npm run desktop:win` could not be run in this environment: `registry.npmjs.org` returns `EAI_AGAIN`, and this runtime does not have the project's `@types/node`, `@types/react`, and `@types/react-dom` installed. No successful Windows release build is claimed.

## 10.2.9 — Release-gate TypeScript nullability and AI context fixes (December 2026)

### Fixed
- Reworked project-import record handling to narrow the selected existing library row once, keep a non-null `activeRecord` through PDF loading/registration, and update the database by its guaranteed ID. This removes the `TS18047` nullability diagnostics without non-null assertions.
- Added a failure guard when an existing project lookup unexpectedly returns no row, instead of continuing with an invalid record.
- Made the AI UI test context stub preserve the required `acquireDoc` contract even when a partial test override explicitly supplies `acquireDoc: undefined`. The fallback is applied after the partial overrides so it cannot be overwritten.
- Bumped the application and lockfile version to 10.2.9 and updated the release-workflow version assertion.

### Verification
- The three TypeScript diagnostics reported by the Windows release pipeline have direct source fixes.
- `package.json` and `package-lock.json` version metadata match; npm lockfile registry validation passes.
- A clean dependency install was attempted but timed out in this environment. Therefore the dependency-backed `npm run typecheck` and `npm run desktop:win` have not been executed here, and no Windows build success is claimed.

## 10.2.8 — TypeScript reliability fixes (December 2026)

### Fixed
- Added an explicit, schema-derived type for the imported project library record and guarded all downstream use when library registration fails.
- Aligned the shared AppContent toast contract with the existing success, error, and warning UI states.
- Added the missing `externalAiSetAppSurfaceReady` method to the public Electron API declaration; the method already exists in the preload bridge.
- Normalized byte-array ZIP parts into standalone `ArrayBuffer` instances before passing them to `Blob`, avoiding `ArrayBufferLike` / `SharedArrayBuffer` incompatibilities in newer TypeScript DOM typings.
- Corrected the AI database tests to narrow nullable sql.js export results before assigning or passing them to Node Buffer APIs.
- Aligned AI UI test fixtures with the current `AiCtxValue` and `SourceSelection` contracts, and ensured lesson-default fixtures include `studentName`.
- Added a small ambient declaration for the optional test-only jsdom shim, allowing the AI/UI test fixtures to remain inside the TypeScript project without adding jsdom as a required runtime dependency.
- Restored the explicit Node and React ambient type packages in `tsconfig.json`; the app uses Node globals such as `Buffer` and `process` and React namespace types, so an empty `types` list incorrectly removed their declarations.
- Kept the actual `tests/` tree inside TypeScript checking, while excluding only archived nested `margyn_work` source to prevent duplicate compilation.

### Verification
- Direct Node JavaScript regression suite: 335 passed / 335 total, including a dedicated test for the supplied TypeScript diagnostics.
- Strict standalone TypeScript check for ZIP and keyboard helpers passed; source TS/TSX syntax transpilation and Electron JavaScript syntax checks passed.
- AI DB test syntax transpilation and lockfile registry verification passed.
- The full dependency-backed `npm run typecheck`, `npm test` bundling step, Next.js build, and Windows/Electron packaging could not be run because npm registry requests failed with `EAI_AGAIN`; no success claim is made for those commands.

## 10.2.7 — English Help Center and layout-independent shortcuts (December 2026)

### Changed
- Rebuilt the Help Center as a concise 8-step guide covering Home, Reader/Split View, annotation and canvas tools, Focus Sessions/History/Library, AI Assistant workflows, Providers/Models/External AI, AI Bridge/Page Audio, Settings, and backup/data.
- Converted every Help Center label, description, navigation control, accessibility label, and guide instruction to English and switched the Help modal to a left-to-right layout.
- Reduced navigation from 20 chapters to 8 focused steps and aligned arrow-key navigation with the English UI (Right = Next, Left = Previous).

### Fixed
- Renderer shortcut normalization now prioritizes physical `KeyboardEvent.code` for printable letters, digits, punctuation, and Numpad keys instead of the locale-dependent `KeyboardEvent.key`.
- Electron AI Bridge shortcut normalization now uses physical codes for letters, digits, punctuation, and Numpad keys, and accepts aggregate modifier state from Electron's Ctrl/Shift/Alt/Meta flags or its modifier list.
- Left and right Ctrl/Shift are treated identically; keyboard layout changes no longer change the stored shortcut token for physical key positions, including custom punctuation bindings.
- The same normalization behavior is used by normal app shortcuts, shortcut recording, Electron raw-key fallback, and native External AI WebContents shortcut interception.

### Verification
- Dependency-free JavaScript regression suite: 334 passed / 334 total.
- Targeted Help, External AI, and Player shortcut/workflow tests: 47 passed / 47 total.
- Added regression coverage for English, Persian, and Arabic keyboard layouts; `Ctrl+Shift+U`, `Ctrl+U`, all Lesson/Quiz bridge letters, punctuation/Numpad keys, and modifier normalization.
- Compiled `src/lib/keys.ts` with strict TypeScript settings and executed its normalizer against ten English/Persian/Arabic and punctuation/Numpad cases: 10/10 passed.
- HelpCenter TSX syntax transpilation passed; Electron JavaScript syntax checks passed; npm lockfile registry verification passed.
- Full dependency-backed TypeScript suite, Next.js production build, Electron runtime test, and Windows EXE packaging were not run because this source workspace does not contain `node_modules`. No packaged EXE is claimed.

## 10.2.6 — Player AI Bridge shortcuts, silent shared-folder export and final Settings polish (December 2026)

### Fixed
- Ctrl+U and Ctrl+Shift+U now use the same editable, persisted Keyboard Shortcuts settings as Lesson and Quiz, are intercepted before Chromium defaults in Electron, and are forwarded while an embedded External AI view has keyboard focus.
- Player audio ZIP export uses the dedicated Electron IPC route and writes `player-audio.zip` into the exact shared `<userData>/ai-bridge` directory used by Lesson and Quiz. The saved package is copied to the Windows file clipboard without showing a Save As dialog.
- Removed the browser Blob-download fallback for Player ZIP export: browser-only Next.js cannot write to Electron's shared application folder or place a Windows file reference on the OS clipboard. It now reports a clear instruction to run the actual desktop Dev app (`npm run desktop`) instead of unexpectedly opening Save As.
- Player import/export success and error states are delivered to the shared AI Assistant footer toast without changing the currently selected Lesson, Quiz, or External AI tab.
- The displayed app version in the title bar, Help Center and Settings/About now comes from `package.json` rather than stale hard-coded values.
- Moved Backup & Restore immediately above About MARGYN and made About the final Settings section. Constrained the Danger Zone copy in a dedicated grid column so Reset Data stays visible and separated.

### Verification
- Dependency-free Node regression suite: 328 passed / 328 total, including the eight previously recurring assertions/fixtures after updating them to the current app architecture.
- Added Player shortcut, native ZIP routing/shared-folder, AI Assistant notice, Settings layout and version consistency tests.
- JavaScript syntax, TypeScript/TSX syntax transpilation and ZIP archive integrity checks passed.
- A dependency-backed Next.js/Electron build and live Windows clipboard test still require a complete local npm install and the desktop runtime; no EXE build is claimed here.

## 10.2.5 — Pre-release persistence audit and Player confirmations (December 2026)

### Player UI and audio actions
- Replaced the browser-native playback-rate selector with a themed listbox menu using the active MARGYN theme and accent color.
- Added per-page voice replacement and deletion actions. Both use a centered, global `ModalPortal` confirmation overlay above all application sections.
- Replacement keeps the old audio until the selected/copy-pasted file has passed validation and is atomically installed; failed operations reload the previous persisted audio.
- Delete removes only the selected project's current page audio. Other pages and other projects remain untouched.

### Persistence and project isolation
- Added independent IndexedDB snapshot stores and recovery snapshots for Core and AI databases in browser-only development. Electron continues to use separate `margyn.db` and `margyn_ai.db` files with independent persistence paths.
- Added project-import identity mapping so copying a `.margyn` project to another path re-keys colliding AI records and their dependent question, attempt, follow-up, and chat-message references. Re-importing to the same destination remains idempotent.
- Project export now flushes Core and AI persistence before serialization, includes saved AI records when the user setting permits, and carries last-page, zoom, and canvas-background state.
- Project audio remains outside the global AI database in a SHA-256 project folder with one audio file per page; backup/restore and reset include the project-audio folder.
- Project AI exports now preserve full chat message history rather than truncating at 500 messages.

### Verification
- Dependency-free Node regression suite: 322 passed / 322 total.
- The 10.2.0 baseline suite was 291 passed / 299 total; eight older assertions/fixtures were stale against the current AI modal helper, adaptive tab-density layout, and pre-splash External AI visibility rules. Those assertions/fixtures were updated, and a dedicated pre-splash visibility test was added.
- Targeted Player workflow and database persistence audit tests passed.
- TypeScript/TSX syntax transpilation: 135 files, 0 syntax diagnostics. Electron JavaScript syntax checks passed for the modified persistence and IPC modules.
- Full `sql.js`-backed AI database runtime tests, dependency-backed `tsc --noEmit`, Next.js build, Electron runtime testing, and Windows installer packaging could not be completed because dependency installation timed out and the complete `node_modules` tree is unavailable. These are not reported as passing.

## 10.2.3 — Player Audio dev/production compatibility (December 2026)

- Fixed Player audio import for browser-only development with IndexedDB persistence and a file-picker fallback; retained the native Electron project-audio store for desktop builds.
- Added a dedicated Player audio ZIP IPC channel and browser ZIP-download fallback for older or out-of-sync dev bridges, resolving `Invalid AI Bridge package type`.
- Prevented browser playback state from retaining full audio Blobs; added Electron IPC integration tests for valid ZIP saves and untrusted caller rejection.

### Fixed
- Player audio import no longer fails in browser-only Next.js development; it uses an IndexedDB page-audio store and browser file picker when Electron preload APIs are unavailable.
- Player audio ZIP export no longer depends on the generic AI Bridge package-type allow-list; Electron now exposes a dedicated Player audio package IPC endpoint.
- An outdated Electron main/preload process falls back to browser ZIP download rather than showing `Invalid AI Bridge package type`.

### Added
- Dependency-free browser ZIP generation with UTF-8 paths, binary page images and CRC32 integrity validation.
- Runtime documentation distinguishing browser-only development storage/downloads from Electron development and installed-app native storage/clipboard behaviour.

### Verification
- Targeted Player playback/workflow tests: 9/9 passed.
- New browser ZIP archive opened and integrity-checked successfully.
- Electron JavaScript syntax and strict TypeScript checks for browser helper modules passed.
- Full build and `.exe` packaging not run because this source workspace has no `node_modules`.

## 10.2.2 — Compact External AI navigation (December 2026)

### Changed
- Merged the External AI account strip and website-tab strip into one compact toolbar.
- Moved Home to the far left, followed by a vertical divider and an active-account selector.
- Replaced the horizontal account chips with a dropdown list; the active account is marked with a green check.
- Kept account-scoped website tabs in the remaining flexible horizontal space, with Add account and account-management actions fixed at the right.
- Removed the redundant account-name label and reclaimed the former second-row height for the embedded website.

### Improved
- The account dropdown closes on outside click and Escape, and native website views are hidden while the dropdown is open so they cannot cover the menu.
- Preserved per-account tab state, tab reordering, tab context actions, account creation, rename, and delete behavior.

### Verification
- TypeScript TSX syntax/transpile check passed.
- All 11 targeted structural checks passed.
- Full app test/build could not be run in this source-only environment because `node_modules` is not present (`esbuild` is unavailable).

## 10.2.0 — Project/page audio lessons (December 2026)

### Added
- Player audio lesson ZIP export (`Ctrl+U`) with the current page image, extracted text, fixed Adaptive Private Mentor prompt, learner settings, and audio-only generation instructions.
- Audio import through the Player file chooser or Windows file clipboard (`Ctrl+Shift+U`).
- Project-isolated, one-track-per-page audio storage under `userData/project-audio`, included in app backup/restore and Reset Data.
- Native playback controls for imported audio files.

### Changed
- Retired clipboard text-to-speech and the unused ONNX TTS engine hook; the Player now plays imported audio files only.

## 8.5.0 — 2026-12-27

### Fixed
- Bridge shortcuts on the External AI tab could be lost, because the controller was unmounted there.
- Remounting the panel could allow a second export to run at the same time.
- Ctrl+L / Ctrl+Q did not work inside embedded websites with a Persian or Arabic keyboard layout.
- Holding a Bridge shortcut repeated the action.
- Lesson import removed the closing ``` of a Lesson that ended with its own code block.
- Iframe loads and in-page route changes could hide a loaded website behind the loading screen.
- Failed pages could cover MARGYN's error message and Retry button.
- Menus and dialogs could be hidden behind the embedded website.
- A damaged account store could be overwritten with an empty account list.
- Redirects inside third-party iframes were cancelled.
- External links to names beginning with "fc" or "fd" were treated as private IPv6.

### Added
- External AI Home lists every account with tab count and status.
- Account-scoped "Close all tabs" with confirmation (sign-ins and storage are kept).
- Clearer proxy, network-change and connection error messages; blocked-link notice.
- WebRTC limited to the default network route in embedded websites.

<!-- Engineering handoff: see CLAUDE_ENGINEERING_HANDOFF.md for repository-specific architecture, verified baseline, audit leads, and next-step execution plan. -->

# MARGYN — External AI workspace release notes

## v8.4.2 — External AI account workspaces

### Account architecture
- Replaced the provider-owned profile model in the active External AI flow with user-created External AI accounts. This is separate from the internal API Provider settings and API-key vault.
- Every account has a random immutable 128-bit ID and one persistent Electron session partition: `persist:margyn-external-ai-<account-id>`.
- Every AI website tab opened within one account receives the same Electron `Session`; different accounts receive different sessions and cannot see one another's cookies, local storage, IndexedDB, cache, service workers, or sign-in state.
- Account display names can be changed without changing the partition or stored authentication state. Duplicate names are rejected for newly created/renamed accounts.
- Added persisted account ordering, active-account selection, account tab definitions, tab ordering, and active-tab selection in `external-ai-accounts.json`, with an atomic last-known-good backup and recovery path.
- Added account switching that hides background views without destroying them. Main-process layout validation also prevents stale renderer messages from exposing a view belonging to a different active account.

### Safe migration
- Added one-time migration from `external-ai-profiles.json`. Each legacy provider-specific profile becomes a separate External AI account with the same ID, preserving its old persistent partition and login data.
- Legacy profiles are intentionally not merged. Automatically merging sessions could mix distinct signed-in identities.
- Added first-launch migration of the old renderer-only tab metadata into the matching migrated account.
- Reset Data now clears both the new account metadata file and the legacy metadata file, while the main process clears account session data.

### External AI UX and tabs
- Added the account bar, create/rename/delete actions, persistent Home navigation, account-scoped website tabs, and provider chooser.
- Removed the provider-profile chooser from the active External AI workflow. Selecting an AI website opens it in the current External AI account.
- Added tab reordering and retained context actions for closing one tab, other tabs, tabs to the right, or all tabs.
- The site-tab surface has no new-tab plus action; Ctrl+T and Ctrl+N are blocked inside embedded website contents. New AI websites are selected from Home.
- Restored the last active account and its last active tab on startup where metadata is available.

### Account storage controls
- Added AI Assistant → Settings → External AI account storage.
- Users can clear one selected account's browser storage without touching other accounts. Active account-owned WebContents and OAuth popup windows are closed before the selected session's storage and HTTP cache are cleared.
- Added a per-account session-operation queue so pending cookie flushes finish before destructive clearing. Opening tabs is blocked while that account is clearing/deleting.
- Clearing storage preserves the account name and tab definitions; deleting an account clears its session and then removes its metadata.

### Embedding, loading, and recovery
- Retained the native-view resize gutter and hardened pointer-capture resize handling.
- Added MARGYN-branded loading UI using the app's own logo asset. Loading is tracked per tab and the native surface is hidden during navigation so the renderer loading surface remains visible.
- Added allow-listed OAuth popup windows that reuse the originating account partition and receive no app preload or privileged Node bridge. Popup navigation and redirects are guarded.
- Added explicit prevention for embedded browser new-window/new-tab shortcuts.
- Improved navigation error classification for DNS, offline, certificate, timeout, and provider-side failures. Recovery UI offers retry or opening the official site in the system browser; that system-browser session is explicitly separate and does not share the embedded account cookies.

### Security and compatibility
- Kept `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, and `webSecurity: true`; no remote page receives the app preload.
- Kept HTTPS-only navigation, provider/auth-origin allow-lists, private/local host rejection, and the restricted sanitized clipboard-write permission.
- The Electron account/session model is independent of MARGYN's internal API Providers and API keys. No core database schema migration was introduced.
- Updated `docs/EXTERNAL_AI_BROWSER.md` and `docs/EXTERNAL_AI_BROWSER_SECURITY.md` to document the new account model and its limits.

### Verification
- Added tests for same-account multi-website session sharing, cross-account isolation, account switching, stale layout protection, account rename, duplicate names, restart persistence, legacy migration, account-scoped storage clearing, cookie-flush serialization, popup partition/security, and blocked new-tab shortcuts.
- All JavaScript tests were executed directly with Node's test runner. See `VERIFICATION_REPORT.md` for exact results and checks that remain unrun.


## v10.2.1 — Player playback stability and streaming

- Replaced whole-file renderer IPC loading with secure, token-scoped `margyn-audio://` disk streaming and byte-range responses for efficient seeking and faster startup.
- Synchronised progress from the actual media clock using animation frames and native media events; reset the real audio playhead and UI progress at end-of-track.
- Wired live playback-rate and volume updates to the HTML audio element, preserving pitch when supported.
- Added regression coverage for byte-range parsing, partial streaming, HEAD requests, invalid ranges, source-token rejection and playback wiring.

## v10.2.4 — Integrated interactive Help Center (December 2026)

- Added an accessible Help button immediately beside the title-bar version chip.
- Added a full-screen, theme/accent-aware Help Center with 20 Persian step-by-step chapters, a grouped chapter navigator, progress indicator, keyboard navigation, focus handling and responsive layouts.
- Included original in-app schematic illustrations for Reader, annotations, notes, canvas, sessions, the seven-day stats lock, Library, AI tools, providers/models, External AI accounts, AI Bridge, Player Audio, settings and backup.
- Documented current workflows and keyboard shortcuts, keeping internal API Providers separate from External AI browser accounts and explaining the 7-day reading-stat visibility delay.
- Help modal opening now suppresses application keyboard shortcuts and occludes native External AI WebContentsViews so the dark backdrop and guide stay above the full application.

## v10.2.12 — Study Protection & Fullscreen
- Added an opt-in, password-protected Study Protection override in Global Settings. Page-number visibility and a compact five-page-neighborhood thumbnail navigator remain hidden by default.
- Passwords are validated and stored as salted PBKDF2-SHA-256 records; re-enabling requires the configured password, changing it requires the current password, and no recovery/reset flow is provided.
- Added low-resolution, sequentially rendered PDF thumbnail previews with a bounded in-memory cache and existing backward-navigation focus protections.
- Added External AI workspace fullscreen with a portal that retains the External AI Home/account/tab bar while hiding the app's other navigation; the native Electron WebContentsView expands to the full workspace width. Exit is available from the toolbar or Escape.
- Added native application fullscreen toggling on F11, including when a native External AI WebContentsView has focus; browser-only development uses the DOM Fullscreen API fallback.

## 10.6.0 — Adaptive maximized startup window

- Main Electron window startup dimensions are now derived from the primary display's usable work area instead of fixed 1600×1000 dimensions with 1440×900 minimums.
- Minimum dimensions are capped by the actual work area, allowing the app to fit smaller laptops, compact displays, and scaled work areas without forcing an oversized restored window.
- The main window is maximized in `ready-to-show` immediately before it is shown, avoiding the earlier hidden-window startup timing race.
- Added regression coverage for large, medium, and compact display sizes and for the Electron startup maximize sequence.
