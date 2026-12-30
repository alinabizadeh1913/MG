# MARGYN — Engineering Handoff & Repository-Specific Execution Plan

> **Read this file first.** It is a repository-specific handoff for the next engineering agent (Claude or another coding agent). It supplements the user's `MASTER ENGINEERING DIRECTIVE`; it does not replace it. It was prepared by inspecting the supplied `MARGYN_v8.4.2_EXTERNAL_AI_ACCOUNTS` source archive. Treat the checked-out source as authoritative and re-check every observation before changing code.

## 0. Mission and operating rules

The objective is to complete a production-oriented audit and implementation across five connected areas: (1) keyboard/data workflows, (2) External AI browser security and legitimate networking, (3) independent persistent account sessions, (4) resource/lifecycle management, and (5) External AI Home/account bulk-tab management.

**Do not spend the task budget rediscovering the repository.** Start with the file map and concrete observations below, verify them against the current checkout, then proceed to root-cause analysis and implementation. Do not treat this handoff or existing reports as proof that runtime behavior is correct.

Non-negotiable boundaries:

- `electron/ai/*`, API provider credentials/models, and the in-app AI engine are a separate subsystem. Do not conflate them with External AI browser accounts or modify them without a demonstrated dependency.
- An External AI account is a browser identity. Its immutable account ID owns a persistent Chromium partition. Provider tabs inside one account share that account's session; different accounts must never share storage.
- Do not weaken Electron security, bypass provider restrictions, spoof identity/location, disable TLS verification, export authentication material, or clear storage as a side effect of ordinary tab/account switching.
- Keep existing application data and migration behavior intact. Prefer targeted changes, no unnecessary dependencies, and no unrelated schema changes.
- Distinguish source inspection, automated tests, build/typecheck, Electron runtime verification, and real provider authentication. Never report one as another.

## 1. Repository map — inspected source locations

| Concern | Primary files | Notes |
|---|---|---|
| Electron lifecycle, window security, keyboard forwarding, IPC | `electron/main.js` | Creates the trusted app `BrowserWindow`; secure flags and navigation guards are configured here. Main window `before-input-event` handles Ctrl+W and forwards key events as `raw-key`. External AI IPC handlers are registered in this file. |
| External AI account/session/WebContents ownership | `electron/externalAiBrowser.js` | Main-process owner of account metadata, persistent partitions, WebContentsViews, popups, tab layout, storage clearing, deletion and shutdown flushing. This is the highest-priority browser architecture file. |
| Preload API boundary | `electron/preload.js` | Exposes narrowly named `externalAi*` and AI Bridge functions to renderer. Review every new IPC capability here and in main-process sender validation. |
| External AI Home and tab UI | `src/components/ai/ExternalAiBrowser.tsx` | Account state, account switch, tab metadata, provider chooser, tab close/reorder and layout synchronization. |
| Application-wide configurable shortcuts | `src/providers/ShortcutProvider.tsx` | Renderer shortcut registry, persistence and dispatch. Do not replace with broad global interception. |
| AI Bridge shortcut execution | `src/components/ai/AiBridgeController.tsx`, `src/components/ai/AiPanelHost.tsx`, `src/components/ai/LessonWorkspace.tsx`, `src/components/ai/QuizWorkspace.tsx` | PDF page capture, Lesson/Quiz ZIP generation, clipboard import and durable result creation. This is not the External AI account store. |
| Clipboard implementation | `electron/ai/windowsClipboard.js`, `src/lib/clipboardText.ts` | Windows file clipboard worker and renderer text clipboard path. Confirm platform-specific behavior. |
| AI Bridge ZIP/data validation | `electron/ai/zipText.js`, `electron/ai/ipc.js` and tests | ZIP creation/reading, path validation and IPC payload handling. |
| Existing architecture docs | `docs/EXTERNAL_AI_BROWSER.md`, `docs/EXTERNAL_AI_BROWSER_SECURITY.md`, `docs/AI_BRIDGE.md`, `docs/AI_BRIDGE_IMPLEMENTATION_REPORT.md`, `docs/EXTERNAL_AI_IMPORT_PROVIDER_INDEPENDENT.md`, `docs/AI_DATA_CLEARANCE.md`, `docs/MODAL_LAYERING.md` | Read these, but reconcile statements against implementation and tests. |
| Tests | `tests/external-ai-browser.test.js`, `tests/external-ai-ui.test.js`, `tests/ai-bridge-workflow.test.js`, `tests/ai-bridge-zip.test.js`, `tests/windows-clipboard.test.js`, `tests/security-wiring.test.js`, plus the full `tests/` suite | Existing suite is substantial; extend it rather than weakening/deleting assertions. |

Project scripts from `package.json` (version `8.4.2`): `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run verify:production-csp`, `npm run verify:package-layout`, and Windows/macOS Electron packaging scripts. `npm test` delegates to `scripts/run-tests.js`; the direct Node test command used for the baseline is documented in §7.

## 2. Verified architecture facts from source

These are source-level observations, not claims of live provider behavior:

1. `electron/externalAiBrowser.js` declares `ACCOUNT_SCHEMA = 2`, validates account IDs as 32 hexadecimal characters, and maps each account ID deterministically to `persist:margyn-external-ai-<account-id>` in `accountPartition()`.
2. `configureSession(accountId)` calls `session.fromPartition(accountPartition(accountId), { cache: true })`. All tabs opened for the same account receive that account's Session object through the `WebContentsView` `webPreferences.session` setting.
3. Account metadata is stored in `external-ai-accounts.json`, written through `writeJsonAtomic()`, with a `.bak` recovery path. Legacy provider profiles are migrated one-to-one using their existing IDs; the code explicitly avoids merging profiles.
4. Remote provider WebContentsViews are configured with `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`, `devTools: false`, and `backgroundThrottling: true`.
5. Provider navigation is constrained by `isAllowedExternalAiNavigation()` and provider/trusted-auth domain roots. Popup windows are assigned the originating account partition and do not receive the app preload.
6. `setActiveAccount()` hides existing views and changes `activeAccountId`; it does not clear the account partition. `setLayout()` only displays a view when its owner matches the active account.
7. `closeTab()` removes the WebContentsView and closes the WebContents; by itself it does not call `clearStorageData()`. `flushSession()` serializes storage/cookie flushes.
8. `clearAccountStorage()` is intentionally destructive and account-scoped: it closes that account's active tabs, flushes, clears storage/cache, and retains account metadata/tab metadata. `deleteAccount()` also clears that account's session data and removes account metadata. Verify confirmation and lifecycle behavior at UI and IPC boundaries.
9. `resetAllAccounts()` is a separate destructive all-account operation. Audit its UI confirmation and ensure it cannot be triggered accidentally.
10. `classifyNavigationError()` already distinguishes several DNS/offline/TLS/timeout/provider-failure cases, but the classification is currently coarse and should be evaluated against Chromium error codes and actual user-facing recovery behavior.
11. `electron/main.js` configures the main application window with isolation/sandbox/web-security flags and blocks untrusted main-window navigation/popups. `restrictPermissions()` is restrictive for the app session. Do not assume this policy automatically governs the separate External AI sessions; inspect their own handlers.
12. `ExternalAiBrowser.tsx` persists account tab metadata via the exposed API and maintains renderer-side tab/account state. It includes migration from legacy renderer localStorage keys.
13. AI Bridge's `Ctrl+L`, `Ctrl+Q`, `Ctrl+Shift+L`, and `Ctrl+Shift+Q` are PDF Lesson/Quiz ZIP export/import operations. They are not generic browser address-bar shortcuts. Existing docs say exports are written to the application profile and the Windows clipboard receives a file reference; import reads clipboard text and validates it before durable storage.

## 3. High-value gaps and risk hypotheses to investigate first

These are concrete audit leads from source inspection. Confirm current behavior and test coverage before implementing; do not assume they are already fixed.

### P0 — Account-scoped “close all tabs” API and Home dashboard

- Main process currently exposes `external-ai:close-all-tabs` as `externalAiBrowser.closeAllTabs()` with **no account ID** (`electron/main.js`, `electron/preload.js`). The underlying `closeAllTabs()` iterates every entry in the global `tabs` Map. This is a global primitive, not a safe per-account operation.
- Renderer `removeTabs()` closes tabs in its currently selected account one by one and updates that account's metadata, while the context menu exposes “Close all tabs” for the current tab strip. This is not equivalent to an explicit Home dashboard operation backed by an account-scoped main-process ownership check.
- `ExternalAiBrowser.tsx` currently renders account selector pills in the top bar and a provider chooser when Home is selected. Verify the complete Home JSX before concluding exact presentation, but source inspection indicates it is not yet a dedicated overview of every account with each account's tab count and independent bulk-close action.
- Implement an explicit main-process method such as `closeAllTabsForAccount(accountId)` (name may vary), validate that the account exists, snapshot only entries whose `entry.accountId` matches, close only those WebContents/popups, preserve the persistent partition and account metadata, clear only corresponding tab metadata, and notify/return an authoritative result. Do not repurpose global shutdown `closeAllTabs()`.
- Add a Home overview for every account, including zero-tab accounts, with accurate counts and a clear account-entry action. Add the requested confirmation modal using the existing modal/portal conventions (read `docs/MODAL_LAYERING.md` and `tests/modal-portal.test.js`). The modal should identify account and count, block background interaction, guard duplicate submissions, and never imply storage deletion.
- Test two or more accounts with tabs in each; close one account's tabs and assert the other account's WebContents, tab metadata, cookies/session partition and login state remain untouched. Also test zero tabs, repeated clicks, stale account IDs and failure paths.

### P0 — Renderer tab metadata versus live main-process WebContents

- `saveAccountTabs()` persists renderer-provided tab metadata, while the main process independently owns live WebContents in a `Map`. Audit all transitions (tab create, renderer reload, account switch, tab close, crash, app restart) for stale metadata or orphaned views.
- Ensure a tab ID has one account owner and that renderer-supplied metadata cannot reassign an existing live WebContents to another account. The existing `openTab()` ownership check is a useful baseline; test it under races.
- Ensure close operations remove metadata and live views coherently. Define behavior for a renderer crash/reload where persisted tabs exist but live WebContents do not (reopen lazily without clearing the persistent session).

### P1 — Keyboard routing and AI Bridge correctness

- Trace configurable shortcut values from `ShortcutProvider.tsx` through `main.js` raw-key forwarding, `externalAiBrowser.js` `before-input-event`, `AiPanelHost.tsx`, and `AiBridgeController.tsx`. Document ownership and deduplication across renderer DOM and native WebContents.
- Embedded External AI pages intercept configured AI Bridge accelerators in `before-input-event`; the application main window also forwards raw key presses. Confirm exactly-once dispatch when focus is in a WebContentsView, normal inputs, rich-text editors, shortcut-recording mode, and rapid repeats.
- Existing AI Bridge export code captures page text/image, applies a 22 MB estimated package guard, writes a ZIP via main-process IPC, and stores an export-session association. Import reads clipboard text, validates Lesson/Quiz content, asks for confirmation, and persists via existing AI storage. Test stale target document/page, navigation during capture, cancellation, clipboard races, very large Persian/Unicode payloads, and rapid duplicate key events.
- Avoid broad global shortcuts or intercepting native typing. Do not change the meaning of the four Bridge shortcuts without explicit compatibility reasoning.

### P1 — Proxy/network behavior is not yet demonstrated

- Source search found no clear `session.setProxy()` implementation in the inspected External AI module. That alone does **not** prove OS proxy/VPN settings are ignored: Chromium/Electron defaults may use system configuration. Verify documented Electron/Chromium behavior for the pinned Electron version and test on supported operating systems.
- Do not add a proxy override merely to make a website load. Preserve OS defaults unless an explicit, user-authorized setting is implemented with clear precedence and reset behavior. Never bypass TLS or provider regional/eligibility restrictions.
- Distinguish DNS, offline, TLS, proxy-auth, timeout, provider refusal, and regional/account restriction errors. Do not infer a provider-imposed block solely from generic `ERR_FAILED`.
- Review diagnostics/logging for URLs, query strings, account IDs, proxy credentials, cookies, tokens, and personal content. Redact sensitive values.

### P1 — Resource strategy needs measurement, not speculative suspension

- Current WebContentsViews use `backgroundThrottling: true`; account switching hides views, but source inspection does not establish safe freezing/suspension. Do not destroy a hidden tab to save memory or clear its session.
- Measure renderer/GPU/process/memory baselines with a repeatable Electron workload before considering further lifecycle controls. Preserve streaming, WebSockets, authentication and long-running provider tasks. If safe suspension cannot be proven for a provider, keep it alive and document the cost.
- Audit popup lifetime, tab Map references, listeners, resize observers, pending promises, `sessionsByAccount`, and app shutdown flush sequencing. A view close is not equivalent to clearing its persistent Session.

### P2 — Existing data workflow boundaries

- Distinguish AI Bridge Lesson/Quiz ZIP import/export from `.margyn` project import/export, AI provider request serialization, and External AI browser account metadata. They are separate formats and ownership domains.
- Inspect `electron/ai/zipText.js` for path traversal, duplicate names, entry/package limits, malformed base64, UTF-8 names and untrusted input handling. Imported content must remain data, never executable code.
- Check whether any requested page-context extraction refers to a separate browser feature; do not invent an extraction feature if none exists. Locate actual code paths and explicitly report absent functionality.

## 4. Required execution plan (repository-specific)

### Phase A — Confirm baseline and map

1. Read this file, then `MASTER ENGINEERING DIRECTIVE` supplied by the user, `package.json`, `docs/EXTERNAL_AI_BROWSER.md`, `docs/EXTERNAL_AI_BROWSER_SECURITY.md`, `docs/AI_BRIDGE.md`, `docs/AI_BRIDGE_IMPLEMENTATION_REPORT.md`, `docs/MODAL_LAYERING.md`, and `VERIFICATION_REPORT.md`.
2. Re-run the relevant `rg` searches and inspect full function bodies before editing. Confirm that the checked-out tree still matches these observations.
3. Produce a concise execution-path diagram for shortcuts and a lifecycle/ownership diagram for accounts, partitions, sessions, tabs, WebContentsViews and popups.
4. Establish baseline tests and environment (OS, Node, npm, Electron, Chromium, Next, TypeScript, hardware). Do not invent missing values.

### Phase B — Implement the smallest coherent change set

1. Fix account-scoped close-all behavior at main-process ownership boundary, expose a typed preload method, validate IPC sender and arguments, and synchronize metadata safely.
2. Build the all-account Home overview and confirmation modal using existing UI/portal conventions. Ensure accounts with no tabs remain visible.
3. Add race/lifecycle guards for account deletion/storage clearing/tab closure and stale renderer operations. Use explicit operation state and stable IDs; do not add arbitrary sleeps.
4. Complete keyboard execution-path tests and fix only demonstrated routing defects.
5. Complete network/proxy/privacy classification based on pinned Electron behavior and supported APIs; do not override system networking without explicit user intent.
6. Add resource measurements and only implement background controls with demonstrated compatibility.
7. Update docs and reports to distinguish implementation from verification.

### Phase C — Verification

Run, record exact commands and outcomes:

- Targeted: `node --test --test-force-exit tests/external-ai-browser.test.js tests/external-ai-ui.test.js tests/ai-bridge-workflow.test.js tests/ai-bridge-zip.test.js tests/windows-clipboard.test.js tests/security-wiring.test.js tests/modal-portal.test.js`
- Full JavaScript suite: `node --test --test-force-exit tests/*.test.js`
- TypeScript: `npm run typecheck` (only if dependencies are installed; otherwise report blocked, not pass).
- Lint: `npm run lint` (record actual outcome; project Next version may affect command compatibility).
- Build/CSP/package checks: `npm run build`, `npm run verify:production-csp`, `npm run verify:package-layout` where the environment supports them.
- Runtime: launch Electron and verify two-account isolation, account switching, tab closure, app restart/session retention, proxy/VPN behavior under a legitimate configured network, popup/login flow, and modal behavior.
- Stress: rapid create/open/switch/close, many accounts/tabs, repeated Home close-all, renderer reload, shutdown during operations. Capture actual measurements and test machine details.

Do not report a test as passed unless its command actually completed successfully. A mocked Session test is not a live authentication test. A successful build is not a runtime test.

### Phase D — Deliverables

- Keep this file current as implementation progresses; add dated “Completed / Not completed / Evidence” notes rather than rewriting history.
- Update `CHANGELOG.md`, `ARCHITECTURE_NOTES.md`, and `VERIFICATION_REPORT.md` with actual changes/results. Preserve prior useful content and avoid claims unsupported by source/runtime evidence.
- Produce a complete versioned project ZIP from the project root. Exclude `node_modules`, build caches, temporary files and secrets; preserve source/assets/config/docs/tests and the established lockfile.
- Inspect the final ZIP listing and run at least archive integrity (`unzip -t`) plus the relevant tests against the final extracted project.

## 5. Important code-level invariants

- `accountId` is the sole authority for account partition selection. Never derive partition identity from provider ID, display name, array index, email address or active tab.
- All tabs for one account share one persistent Session; different account IDs must resolve to distinct partitions.
- Closing a tab or all tabs is non-destructive to account storage. Clearing storage and deleting an account are separate explicit operations.
- A tab close for account A must not affect account B, even if both use the same provider website.
- Persisted tab metadata and live WebContents ownership must be reconciled deterministically; never trust renderer data as proof that a live view exists.
- Do not send cookies, passwords, tokens, localStorage or IndexedDB contents over IPC or into diagnostics.
- Remote pages never receive MARGYN's privileged preload or Node integration.
- Keep `contextIsolation`, sandbox, `webSecurity`, certificate validation and navigation restrictions enabled.
- AI API provider settings/keys remain outside External AI account/session architecture.
- Network compatibility means honoring legitimate OS/user configuration, not bypassing service restrictions or changing identity/location.
- No performance percentage is acceptable without before/after measurements on a stated environment.

## 6. Source areas to inspect for keyboard/data workflows

- `src/providers/ShortcutProvider.tsx` — configurable shortcut registry, editable bindings, renderer dispatch and listeners.
- `electron/main.js` — `before-input-event` raw key forwarding and IPC registration.
- `electron/externalAiBrowser.js` — WebContents `before-input-event` handling of AI Bridge bindings and `shortcutComboFromInput()`.
- `src/components/ai/AiPanelHost.tsx` — lazy AI panel mount and dispatch bridge.
- `src/components/ai/AiBridgeController.tsx` — export/import controller, page capture, clipboard and durable import path.
- `electron/ai/ipc.js`, `electron/ai/zipText.js`, `electron/ai/windowsClipboard.js` — privileged persistence, ZIP validation and OS clipboard.
- `src/lib/clipboardText.ts` — renderer text clipboard.
- Also search all `keydown`, `before-input-event`, `raw-key`, `shortcut-triggered`, `ipcRenderer.on`, and event subscription cleanup sites. Do not assume every shortcut is in the AI Bridge provider.

For page-context extraction, first establish whether the product has a real supported feature and trace its actual target WebContents. Do not add broad DOM scraping or collect authentication/private storage. Any extraction must bind its result to immutable tab/account identity and cancel or reject stale results after navigation/tab changes.

## 7. Baseline verification performed while preparing this handoff

Environment: the supplied archive was extracted in a Linux container. The project `package.json` reports MARGYN `8.4.2`. The full direct JavaScript test suite was executed from the extracted project root:

```bash
node --test --test-force-exit tests/*.test.js
```

**Observed result: 273 passed, 0 failed, 0 cancelled, 0 skipped** (Node reported approximately 3.59 seconds).

This is a baseline for the supplied archive before any source changes in this handoff. It is not evidence of a TypeScript check, Next production build, Electron packaging, live Electron runtime, real provider login, proxy/VPN test, resource benchmark, or manual UI acceptance. Those remain unverified in this environment unless the next agent executes them.

## 8. Handoff status

- [x] Supplied ZIP opened and source tree inspected.
- [x] Project scripts, relevant file inventory, External AI session ownership, account UI flow and shortcut paths inspected.
- [x] Existing JavaScript test suite executed: 273/273 passed at baseline.
- [x] Repository-specific execution map and high-value audit leads documented in this file.
- [ ] No product source-code implementation has been made as part of preparing this handoff.
- [ ] Account-scoped Home bulk-close feature and confirmation modal still require implementation/verification.
- [ ] Typecheck, lint, production build, Electron runtime, provider authentication, network/proxy and performance benchmarks still require execution.

**Instruction to the next agent:** continue from the concrete audit leads above. Do not claim the uncompleted items are implemented. Fix the root cause, add regression tests, run the full suite, update the reports, and package the complete project.

## 9. Update 2026-12-27 (8.5.0)

Status and evidence are in `CLAUDE_COMPLETION_SUMMARY.md` and `VERIFICATION_REPORT.md`.
