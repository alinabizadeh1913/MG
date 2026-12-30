# External AI Full-Workspace Fullscreen Fix

## Root cause

The earlier implementation moved the live `ExternalAiBrowser` subtree from the AI panel into `#margyn-app-content` with a React portal, while simultaneously collapsing the owning `AiPanel` to zero width. This changed the browser host's DOM placement during a transition even though Electron positions the native `WebContentsView` from the host element's measured rectangle. It also left the overlay vulnerable to the app rail's higher sibling stacking order (`AppRail` at z-index 1100 versus the workspace column at z-index 1000). The combined layout and native-view coordinate/layering behavior could hide the panel/launcher without reliably putting the website in front of the Reader.

## Fix

- Fullscreen now expands the existing `AiPanel` in place using fixed positioning below the Electron title bar; the External AI toolbar remains at the top of that panel.
- The External AI browser subtree is never portaled or reparented, so the active tab's native `WebContentsView`, browsing session, URL, and navigation state remain mounted.
- The `AppContent` workspace stacking context is raised above `AppRail` only while the fullscreen panel is present. The `WebContentsView` bounds continue to be calculated from the same `webAreaRef.getBoundingClientRect()` and passed through the existing `externalAiSetLayout` IPC.
- Closing the AI panel or switching away from the External AI tab exits this in-app fullscreen mode. Escape remains an exit mechanism. The OS window's native fullscreen behavior remains separate and unchanged.

## Regression coverage

The External AI UI tests now assert the in-place/no-portal contract, fixed panel geometry, the conditional workspace stacking layer, and continued native-view bounds measurement. The existing F11/native fullscreen tests are unchanged.

## Verification

- Focused External AI, native browser, Escape/F11, modal-portal, and fullscreen regression tests: **64 passed, 0 failed**.
- Full direct JavaScript test set: **364 passed, 3 failed**. The same three failures reproduce unchanged against the original uploaded archive: one stale AI tab-layout assertion in `tests/core-db-transaction-recovery.test.js` and two orange-accent contrast assertions in `tests/theme-contrast.test.js`.
- TypeScript/TSX syntax transpilation: **passed** for `ExternalAiBrowser.tsx`, `AiPanel.tsx`, and `AppContent.tsx`.
- The repository's `scripts/run-tests.js` and production build could not be completed because dependencies are not installed (`esbuild` is missing); `npm ci --ignore-scripts` timed out in this environment.
- A live packaged Electron visual check was not possible here. It is still required to confirm the native `WebContentsView` paints exactly over the app rail/header in the packaged application; automated DOM tests cannot fully emulate Electron's native view layer.
