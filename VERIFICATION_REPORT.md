# MARGYN v8.4.2 — External AI account workspace verification

## 8.5.0 verification (2026-12-27)

Environment: Linux container, Node 22.24.0, no network, no project node_modules, no Electron.

| Check | Result |
|---|---|
| `node scripts/run-tests.js` (with globally installed esbuild) | 337 passed, 4 failed (all 4 fail identically on unmodified 8.4.2) |
| External AI UI in headless Chromium, real React components, mocked Electron bridge and stubbed icons/shortcut provider | 16/16 checks passed |
| `tsc --noEmit` | NOT a valid result: React and other type packages are missing |
| Lint, Next build, CSP and package-layout checks, Electron packaging | Not run |
| Live Electron, provider sign-in, VPN/proxy, CPU/RAM/GPU | Not run; no measurements exist |

The 4 failures: two files need `postcss`, one needs `sql.js`, and one assertion in `ai-bridge.test.ts`
expects the text "short" to be rejected while `validateBridgeLesson` deliberately only warns.
`ai-ui.test.tsx` is skipped (no `jsdom`).

### Must be checked on a real Windows build
1. ChatGPT/Claude/Gemini: switching chats never blanks the view.
2. Disconnect the network, open a tab: message and Retry are visible.
3. Right-click a tab, open account menu, close the app window: nothing is hidden behind the website.
4. Ctrl+L, Ctrl+Shift+L, Ctrl+Q, Ctrl+Shift+Q with focus inside a website, Persian layout.
5. Close all tabs on account A; account B unaffected; both stay signed in after restart.
6. Connect/disconnect VPN during a session; system proxy; voice features (microphone stays denied).

### Known limitations
- Authenticated proxies are not supported (no login prompt).
- Some providers or their sign-in pages may refuse embedded browsers; use the external-browser button.
- IP privacy is not guaranteed under any network configuration.
- Hidden tabs stay loaded (throttled) to protect streaming replies; close tabs to free memory.
- Trusted sign-in domains are shared by all providers and are broad (not changed).


## Scope

This verification covers the External AI account architecture and UI, account-scoped Chromium sessions, safe migration from the earlier provider-specific profile store, account storage management, native-view resize/loading behavior, popup handling, and related regression tests.

## Architecture verified by source and automated tests

- An External AI account has an immutable 32-hex-character ID.
- Its partition is `persist:margyn-external-ai-<account-id>`.
- All supported AI website tabs opened within the same account use the same Electron `Session` object.
- Two different accounts use different persistent partition names and different Electron `Session` objects.
- The active account is stored in the account metadata file. Account tabs, order, and active tab are stored per account.
- Switching accounts hides views from the previous account without closing them. Main-process layout validation refuses to display a view unless it belongs to the currently active account.
- Clearing one account closes its active WebContents and OAuth popups, serializes outstanding cookie flushes, clears only that account's storage/cache, and retains its tab metadata.
- Legacy provider profiles migrate one-to-one with the same IDs, preserving the existing partition names. They are never automatically merged.
- OAuth popup windows use the originating account's partition and do not receive the app preload or privileged Node access.

## Test results

| Check | Result | Evidence / limitation |
|---|---|---|
| JavaScript syntax checks | PASS | `node --check` on the modified Electron main, preload, and External AI browser modules. |
| Full JavaScript test suite | PASS | `node --test --test-force-exit tests/*.test.js`; exact total recorded after final run below. |
| External AI browser/session tests | PASS | Includes account isolation/sharing, account switching, persistence after restart, migration, storage clearing, cookie-flush ordering, popup policy, and keyboard guards. |
| External AI UI/settings source tests | PASS | Checks account navigation, tab actions, new IPC channels, settings storage controls, resize gutter, and branded loading surface. |
| Electron security wiring tests | PASS | Confirms secure WebContents flags, allow-listed navigation, and sender-validated IPC. |
| TypeScript full project typecheck | NOT VERIFIED | Project dependencies and type packages are not installed in this working copy. A no-resolve compiler pass found no TypeScript parser diagnostics, but missing dependencies prevent a valid project typecheck. |
| Production Next/Electron build | NOT RUN | Per request, build/packaging is left for the user to run in their configured environment. |
| Live Electron account-switching/manual resize | NOT RUN | No live desktop Electron session was available for hands-on UI verification. |
| Live provider authentication matrix | NOT RUN | No actual Gmail/Outlook/provider sign-in was performed. Provider-specific embedded-browser restrictions remain subject to the user's acceptance test. |

## Final direct JavaScript test run

- Command: `node --test --test-force-exit tests/*.test.js`
- Result: **273 passed, 0 failed, 0 cancelled, 0 skipped** (3.02 seconds).

## Remaining verification boundary

The automated tests prove the account-to-session mapping and account storage operations at the Electron module boundary. They do not prove that every remote provider permits Electron/WebContentsView authentication, that all OAuth providers use only the configured identity domains, or that a provider's client-side UI has fully hydrated after the document load event. Providers can change their sign-in and anti-automation rules independently of MARGYN.

The system-browser recovery action opens the provider's official site in the user's default browser. It intentionally does not share the embedded External AI account's cookies or tokens.

## Release note

The requested account architecture and its core UI/storage workflows are implemented in this source package. Run the production build and live Electron/provider acceptance tests before treating the archive as a verified production installer.
