# Persistence and page-cleanup fixes

This patch addresses the reported drawing-save failures and related page/tab cleanup races.

## Changes

- Reworked Electron SQLite snapshot replacement for Windows. Existing database files are moved to a recoverable backup before the new snapshot is installed, avoiding Windows `rename`-over-existing failures.
- Serialized database snapshot writes in the Electron main process so concurrent save requests cannot overwrite one another out of order.
- Added startup recovery for a database backup left behind by an interrupted Windows save.
- Made ink flushes durable: page/tab changes, clear/delete operations, exports, and close flows now wait for the SQLite snapshot to be written to disk rather than merely scheduling a debounced save.
- Retain the newest pending drawing snapshot after a failed save so it is not silently discarded.
- Flush ink before closing and cleaning up blank/infinite tabs to prevent late unmount saves from recreating deleted drawing rows.

## Canvas text paste and selection fixes (2026-12-24)

- Prefer clipboard text over a simultaneous PNG preview, so copied text from slide editors remains a native editable text object. Use HTML text as a fallback when plain text is unavailable; image-only clipboard data still imports as an image.
- Keep selection frames visible after the pointer leaves the canvas or the application briefly loses focus. Repaint selection overlays after canvas resizing and zoom changes.
- Allow text objects to use selection resize handles, and prioritize those handles over the text I-beam cursor.
- Make an already-selected text block draggable as an object while keeping double-click-to-edit behavior.
- Reset and repaint selection overlays after text, image, and in-app object pastes.

## Validation

- `electron/main.js` passes `node --check`.
- `useInkCanvas.ts` and `inkRender.ts` pass TypeScript transpilation syntax checks.
- `electron/main.js` passes `node --check`.
- A full Next.js typecheck/build and the project test suite were not run: dependency installation could not complete because the configured npm mirrors were unreachable (`EAI_AGAIN`).

## PDF reference and global AI page-image settings (2026-12-24)

- Fixed PDF AI references that could fail while a PDF was already open. Chat references now acquire a PDF.js document from the selected tab's saved file when its viewer is not mounted, and validate page numbers against the actual document rather than stale tab metadata.
- Decoupled viewer-document registration from byte-buffer loading so tab path changes cannot leave the AI registry pointing at a previous PDF.
- Added a persistent **Send PDF page images to AI** switch in AI Assistant → Settings. It is stored with the durable `ai.settings` record in the AI database and defaults to OFF for both new and existing databases.
- When enabled, supported vision routes receive each selected page image together with its extracted text (up to 6 pages per request). If the selected route is text-only, selectable text is still sent without images; scanned/image-only pages require a vision-capable route. When disabled, PDF page images are never attached.
- Applied the same preference to PDF-reference chat, Lesson, Quiz, lesson/quiz follow-up chat, and in-workspace follow-up regeneration.
- Added database coverage for the default-off behavior and persistence of the enabled preference across restart.

## Validation for PDF/AI changes

- All changed TS/TSX files passed TypeScript transpilation syntax checks.
- `electron/main.js` and `electron/preload.js` pass `node --check`.
- Full typecheck, Next.js production build, and the project test suite remain unverified because this extracted workspace has no `node_modules`; the previous dependency installation attempt could not reach the configured npm registry (`EAI_AGAIN`).


## Provider catalogue, model health and billing-safety fixes (2026-12-25)

- Replaced generation-based model probes with authenticated provider catalogue GET requests only. Model discovery sends no prompt, creates no completion and reports zero generation tokens.
- Model catalogue refresh checks every saved API key (up to three concurrent requests), merges successful catalogues and does not let one invalid key hide models reachable with another key.
- Model status now distinguishes **Works** (a real user request succeeded), **Listed** (the provider returned the model ID), and **Unverified** (the catalogue is incomplete, failed or did not include the ID). A missing model ID, rate limit, quota error, authentication issue, unsupported input, network error or provider outage no longer becomes **No access**. That status is reserved for an explicit model-unavailable response from the provider.
- Migrated legacy model-health cache entries: old `unavailable` and `blocked` statuses created by the previous unreliable probe are reset to `unknown`; known successful usage is retained. API-key fingerprints now use the full key material hash rather than a short prefix.
- The model pickers now provide **All / Free / Paid or unverified** views. All includes live catalogue, saved, suggested and registry-listed model IDs. A failed refresh preserves the last successful model list. Both the Active Provider hub and per-provider settings expose the full list.
- Tightened the Free Only billing gate to exact allow-listed models and verified no-paid-fallback routes. Arbitrary IDs ending in `-free`/`:free` no longer bypass the guard on unrelated custom providers; OpenRouter `:free` variants and `openrouter/free` are treated as zero-priced routes. Paid Mode retains its explicit confirmation phrase.
- Added Groq Free Plan model IDs listed in the official rate-limit catalogue. The UI explicitly warns that the same IDs are billable on Groq Developer tier and that the model-list API cannot identify the account's billing tier.

## Validation for provider/model changes

- All 59 plain-JavaScript tests pass, including new checks for token-free model refresh, multi-key catalogue merging, false-negative status prevention, and migration of old health records.
- Changed TypeScript/TSX files pass TypeScript transpilation syntax checks.
- Full project type-check/production build could not complete because this extracted workspace does not contain `node_modules`; `tsc` therefore reports missing dependency/type declarations. No claim of a successful Next.js production build is made.

## Splash screen and MARGYN wordmark polish (2026-12-25)

- Replaced the old 0%-to-200% background shift with a seamless repeating specular sweep. The highlight now travels left-to-right, at 2.8 seconds per cycle, and the repeating pattern joins cleanly at the loop boundary.
- Applied the same wordmark class to the Splash Screen so the MARGYN lettering has the same animated highlight on both the Home screen and loading screen.
- Added a refined, responsive splash composition: restrained orbital logo frame, layered but static ambient background, compact progress module, clear status/percentage, stage markers and a quieter footer.
- Reduced vertical gaps between logo, brand text and loading details. Kept the effects light by avoiding animated blur and removing backdrop blur; the remaining motion uses transforms/opacity or a small clipped text gradient.
- Extended the splash by exactly 2,000 ms after the original minimum-duration and app-ready conditions are both satisfied. The progress holds at 99% during this finishing window, then proceeds through the existing ready/exit sequence.
- Added `public/logo.png` from the existing installer brand asset so the `/logo.png` paths used by Home and Splash are present in the exported project.

## Validation for splash changes

- SplashScreen TSX syntax transpilation: passed.
- Global stylesheet PostCSS parse: passed.
- Full Next.js type-check, production build and Electron runtime visual test were not run because this workspace does not include `node_modules`.

## Diagonal MARGYN wordmark highlight refinement (2026-12-25)

- Replaced the straight horizontal shine with a single refined 112-degree diagonal metallic highlight.
- Increased the sweep speed from 2.8 seconds to 1.2 seconds per pass while preserving left-to-right travel.
- Kept the gradient's start and end areas in the base wordmark colour so the looping highlight enters and exits outside the letters instead of flashing at the reset.
- Applied the shared style to both existing wordmark instances: the Home/Empty Workspace screen and the Splash/Loading screen.
- Updated the reduced-motion fallback to show a static diagonal glint without running the animation.

## Validation for diagonal wordmark change

- Global stylesheet parsed successfully with PostCSS.
- Confirmed the shared shimmer class is used by both the Home and Splash wordmarks.
- Confirmed the active sweep duration is 1.2 seconds and direction is left-to-right.
- Full Next.js build and Electron visual runtime test were not run in this workspace.

## Global theme and contrast accessibility audit (2026-12-25)

- Kept the MARGYN Ink Navy brand accent locked at `#2B5282` in both light and dark appearance modes. No mode-specific lightening or darkening is applied to this brand colour.
- Recalibrated all 16 accent palettes into separate solid-fill foregrounds and light/dark accent-text colours. Automated checks require at least 4.5:1 contrast on the panel and the 10% accent-soft composite surface; every solid fill is paired with a contrast-safe foreground.
- Fixed the AI Lesson/Quiz Example callout so its label is selected against the actual composited surface, while its content always uses neutral body ink. This removes the white-on-pastel contrast failure visible in the supplied screenshot.
- Improved Snow Pearl helper/faint text and dark-mode dim/faint neutrals; the dim/faint tokens now clear 4.5:1 on their respective panel surfaces.
- Remapped pale light-mode success, danger, warning, info, violet and fuchsia text utilities to deeper readable shades. Solid emerald/rose actions now use AA-safe fills, while translucent badge surfaces retain their intended accent text rather than inheriting solid-button foreground rules.
- Replaced a hard-coded provider rate-limit warning colour with the appearance-aware `--nm-warning-strong` token.
- Removed the special-case yellow accent foreground override; Golden Yellow and Chartreuse now use the same central fill/foreground pairing as every other accent.
- Corrected theme fallback values to Ink Navy, and aligned theme documentation with the actual default brand palette.

## Validation for theme and contrast changes

- 67/67 plain-JavaScript tests pass, including eight theme/contrast checks.
- All 16 accent fill and text combinations pass calculated WCAG AA contrast thresholds on the intended neutral and accent-soft surfaces.
- Global stylesheet parses successfully with PostCSS (287 rules, 837 declarations).
- Changed TypeScript/TSX files were syntax-transpiled with the globally installed TypeScript compiler.
- Full project type-check, Next.js production build and Electron visual runtime test were not possible because this extracted workspace does not contain `node_modules`. No production-build success is claimed.

## Global modal stacking and fullscreen-safe overlays (2026-12-25)

- Added `src/components/ModalPortal.tsx` as the shared application-level modal host. It escapes nested stacking contexts so the Electron title bar, navigation rail, reader toolbar, AI pane, floating menus and other app chrome cannot paint above a modal backdrop or panel.
- The portal uses a dedicated top-level stacking plane (`z-index: 2147483646`) with pointer events delegated to the overlay content.
- When native DOM fullscreen is active, dialogs mount inside `document.fullscreenElement`; in a normal window they mount directly under `document.body`.
- Migrated Settings developer profile/reset, History confirmations, page notes/delete confirmation, PDF leave/go-to-page, chat delete/settings, AI Library delete, main Library clear-history, system dialogs and the reusable AI `Modal` component to the shared portal.
- Quiz assessment exit confirmation now uses the global modal layer instead of being constrained to the AI assistant panel.
- Added `docs/MODAL_LAYERING.md` and five automated modal-layer regression tests.

## Validation for modal layering

- All 105 TypeScript/TSX source files passed TypeScript transpilation syntax checks.
- 72 directly runnable JavaScript tests passed, including all previous AI billing/engine and theme contrast tests plus the new modal portal regression tests.
- Full Next.js build, browser rendering test and Electron visual test were not run because this extracted workspace does not contain `node_modules`. The source syntax and test suite results are not a substitute for a production build or a live visual run.

## MARGYN wordmark shine balance refinement (2026-12-25)

- Tuned the shared wordmark sweep from 1.2s to a balanced 2.05s cycle, retaining constant-speed linear motion and the left-to-right travel direction.
- Rebuilt the diagonal highlight as one broad, smooth luminance crest with soft shoulders. Removed the adjacent accent/white peaks that could read visually as two parallel slanted lines.
- Increased the single ribbon's transition width while keeping the sweep subtle and readable in both light and dark themes.
- Applied the exact same shared effect to the Home/Empty Workspace and Splash/Loading wordmarks; the reduced-motion fallback shows one matching static glint.
- Added four regression tests covering the single highlight peak, ribbon width, speed/direction, shared Home/Splash usage and reduced-motion fallback.

## Validation for wordmark shine refinement

- Global stylesheet parsed successfully with PostCSS.
- Four focused wordmark-shine regression tests pass.
- Full Next.js build and live Electron visual test were not run in this environment.


## Single-ribbon MARGYN wordmark correction (2026-12-25)

- Replaced the previous multi-tone translucent shoulders with one opaque, monotonic silver-to-white highlight ribbon. The translucent accent rails that appeared as two dark parallel lines in dark mode have been removed entirely.
- The animation now uses one gradient layer, one white luminance peak and two pale transition stops. All stops are opaque, so the background cannot show through as a dark gap between highlight rails.
- Increased the sweep speed from 1.95s to 1.70s per pass (approximately 15% faster), retaining linear, constant-speed left-to-right movement.
- Added a dark-mode-specific silver wordmark base (`194 204 218`) so the single white ribbon remains visible against the dark theme without adding another stripe. Light mode continues to use the regular theme text colour.
- Removed the obsolete Splash-only wordmark style hook. Home and Splash now rely on the exact same shared class and filter. The reduced-motion fallback uses the same single-ribbon colour sequence.

## Validation for single-ribbon wordmark correction

- All 77 directly runnable plain-JavaScript tests pass, including five focused wordmark regression tests for a single opaque gradient layer, the absence of translucent side rails, 1.70s LTR timing, theme consistency, Home/Splash reuse and reduced-motion rendering.
- The complete `globals.css` was parsed with PostCSS.
- Chromium visual rendering was performed using the project's actual global stylesheet and the Home/Splash wordmark class in both light and dark modes. Both views showed one moving highlight ribbon; the browser-computed gradient had exactly one `linear-gradient()` layer and the animation position advanced between frames.
- Full Electron application startup and the full `npm test` runner were not available because the extracted project does not contain `node_modules` (the runner requires `esbuild`). The Chromium check validates the real project CSS and wordmark markup classes, not the entire Electron shell.

## Electron runtime download fallback
- Kept the pinned Electron 44.4.3 package version.
- Added a Windows x64 fallback for Node `fetch failed`: curl.exe + PowerShell extraction.
- Added independent pinned SHA-256 verification before extraction and validation of `electron.exe` plus `resources/electron.asar`.
- Added npmmirror as a secondary source after Huawei Cloud.
- Removed obsolete Electron mirror keys from `.npmrc` to stop npm 12 unknown-config warnings.
- See `docs/ELECTRON_INSTALL.md`.


## AI Settings TypeScript release-gate correction (2026-12-26)

- Added `AiSettingsPatch`, a dedicated nested-partial update type matching the existing atomic merge implementation in `src/db/ai.ts`.
- `lessonDefaults`, `quizDefaults`, and `persistence` can now receive leaf-only patches without requiring unrelated sibling settings fields.
- `difficultyDistribution` accepts a partial set of difficulty counters; the DB update merges those counters into the latest durable distribution before persisting.
- Updated the AI context, panel, and database update signatures to use the same patch contract.
- This resolves the four TypeScript diagnostics reported from `AiSettingsView.tsx` (lines 474, 488, 499, and 706) without weakening compiler settings or adding type suppressions.
- Validation in this workspace: targeted strict TypeScript contract check passed; `node --test tests/*.test.js` passed 199/199. Full project typecheck and Windows release pipeline still require the installed project dependencies and a Windows runtime.
