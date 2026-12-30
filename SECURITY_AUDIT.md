# MARGYN — Security Patch Source Candidate

**Assessment date:** 2026-12-26  
**Scope:** Source-code review and targeted hardening of the uploaded MARGYN project.  
**Important status:** This archive is a *security-patch source candidate*. It is not a certified production build and must not be described as fully penetration-tested or completely secure until the blocked build/runtime checks listed below have been completed.

## Executive summary

The project is an Electron desktop application using Next.js static export, React, TypeScript, SQLite/sql.js and Electron Builder. The packaged application loads the exported UI through the custom `app://bundle` protocol. Development/standalone Next.js commands are now bound to `127.0.0.1` rather than all network interfaces.

The most important user-facing security change protects the Personal API Key Magazine at rest while retaining its existing add, save, view, copy, edit and delete workflow. Personal key values are encrypted through Electron `safeStorage` in the main process. The renderer receives decrypted values only when the trusted local UI explicitly loads the magazine, which is required to preserve the requested reveal/edit/copy functionality.

The original project archive was not modified. All source edits were made in a separate working copy. No `node_modules` directory, user database, local credentials, installer, or build output is included in this source archive.

## Findings and remediation

| Area | Finding in supplied source | Remediation in this patch | Status |
|---|---|---|---|
| Personal API Key Magazine | Legacy magazine entries were stored as plaintext JSON in the AI SQLite database. | Added encrypted magazine records in the Electron main-process keystore, strict validation, safe-storage availability checks, migration of legacy entries, clearing of legacy DB values and scrubbing of known rolling/timestamped/quarantine backups. Existing UI actions are retained. | **Patched in source; migration runs on first use of the patched app.** |
| OS secret storage | Electron Linux `basic_text` may report encryption available while using a hard-coded password. | Persistent Personal API Key Magazine writes/reads now fail closed when the selected Linux backend is `basic_text`; no silent plaintext fallback is used for this magazine. | **Patched in source.** |
| IPC trust boundary | Sensitive IPC needed stronger checks that requests came from the active app main frame. | Added sender, main-frame and trusted app-origin checks to relevant main-process and AI IPC surfaces. | **Patched in source; runtime verification pending.** |
| Electron renderer | BrowserWindow security settings and navigation/popup restrictions needed tightening. | Enabled sandbox/web security/context isolation, disabled Node integration and webview, disabled DevTools for the packaged app, removed CSP bypass, and restricted navigation/popups/external URL handling. | **Patched in source; runtime verification pending.** |
| File IPC | Some path-based IPC operations needed tighter file type, size and managed-directory constraints. | Added extension, size, regular-file, symlink and managed-library-root checks to the reviewed read operations. | **Patched in source; runtime verification pending.** |
| Content Security Policy | The renderer required a restrictive policy. | Added CSP restricting object/frame/base/form sources; production script policy excludes `unsafe-eval`. Development-only allowances are limited to local development/HMR. | **Patched in source; browser compatibility test pending.** |
| Development server binding | Development and `next start` commands did not explicitly pin loopback. | Set both commands to `--hostname 127.0.0.1`. | **Patched in source.** |
| Custom AI endpoint transport | Remote custom API endpoints could use cleartext HTTP. | Remote custom endpoints now require HTTPS; HTTP is allowed only for explicit loopback development/local services. URL credentials, query strings and fragments are rejected. | **Patched in source.** |
| Package/secret hygiene | Local credentials, databases, key stores and certificate files must not enter source control. | Expanded `.gitignore` patterns for environment files, local databases, AI credential files, keystores and signing material. Scanned the supplied source archive for common live-key/private-key patterns; none were found. | **Source scan passed; inspect future release bundles as well.** |
| Dependency versions | The supplied lockfile resolves Next.js 15.5.25 and React/react-dom 19.3.0. Current security releases are newer. | No dependency or lockfile bump was made because the package registry could not be reached reliably during this run. | **Open release blocker; details below.** |

## Personal API Key Magazine behaviour and migration

- The existing user workflow remains: add a key, save it, reveal/view it, copy it, edit it and delete it.
- Disk persistence stores ciphertext in the OS-backed Electron keystore rather than plaintext API key values in the AI database.
- Existing plaintext magazine entries are merged into the encrypted store on first load of the patched application. The encrypted entry takes precedence if an earlier migration was interrupted.
- The legacy AI database value is cleared from saved and temporary scopes, then the current sanitized database is copied over recognized historical AI database backups and quarantine/temp files. A pending scrub state is retained so cleanup can be retried after interruption.
- If secure OS storage is unavailable, the magazine fails closed rather than silently saving plaintext. This may block viewing/saving on unsupported Linux configurations until a proper OS secret store (GNOME Keyring/libsecret or KWallet) is available.
- API key plaintext necessarily exists in app memory while the user is viewing/editing it and may enter the OS clipboard when the user chooses Copy. This feature cannot protect a key from malware or a compromised account/renderer already running with the same user's permissions.

Electron documents that `safeStorage` uses OS cryptography, but its protection depends on platform/backend. In particular, Windows DPAPI does not protect secrets from other apps running as the same user, and Linux `basic_text` is not meaningful at-rest protection. See: https://www.electronjs.org/docs/latest/api/safe-storage

## Dependency release blocker

The supplied `package-lock.json` currently resolves:

- `next`: **15.5.25**
- `react`: **19.3.0**
- `react-dom`: **19.3.0**
- `electron`: **44.4.3**

As of the assessment date, the Next.js team identifies **15.5.31** as the patched 15.5 maintenance release for its December 15, 2026 security update: https://nextjs.org/blog/december-2026-security-release

The React Server Components advisory identifies **19.3.0** as affected for the relevant RSC packages and **19.3.1** as patched; it also notes that applications whose React code does not use a server are not affected by that particular issue: https://github.com/react/react/security/advisories/GHSA-xqc2-xf4c-x3h3

This MARGYN source config uses Next.js static export (`output: export`) and the packaged desktop app loads the exported UI through `app://bundle`; it does not intentionally run a public Next.js server in the packaged app. That reduces exposure to server-side Next.js/RSC attack paths in the packaged desktop runtime, but it does not justify leaving known-outdated dependencies in a future web/server deployment. The exact runtime applicability was not dynamically tested here.

An attempt to refresh the lockfile was blocked by npm registry DNS resolution (`EAI_AGAIN registry.npmjs.org`). The dependency files were therefore left mutually consistent and unchanged rather than fabricating a partial lockfile. **Before public release, update Next.js to at least 15.5.31 and React/react-dom to at least 19.3.1 within the same supported major line, refresh `package-lock.json`, run the complete checks, and rebuild the installer.**

## Other residual security considerations

1. **Core project encryption compatibility:** the existing project/archive encryption path retains its legacy compatibility key and its historic fallback behaviour. These were not removed in this pass because doing so without a separate file-format/key migration could make users' existing `.margyn` data unreadable. A separate compatibility-preserving cryptographic migration is recommended.
2. **AI database:** this patch encrypts the Personal API Key Magazine secrets, not every record in `margyn_ai.db`. Other local AI data/settings/history may still be readable to a local user with filesystem access. Whole-database encryption would need separate design and migration testing.
3. **Application signing:** the supplied build configuration does not establish a production code-signing identity. Obtain and configure valid Windows/macOS signing credentials before commercial distribution. Do not put signing certificates/private keys in this source ZIP.
4. **Network/private-host validation:** URL checks reject common local/private literal host forms, but a complete SSRF defence for arbitrary DNS names requires DNS resolution/rebinding-aware validation at connection time. This pass did not implement a general-purpose network egress proxy.
5. **Current-user malware:** OS-backed key storage protects at-rest files to the extent guaranteed by the host OS; it is not a defence against malware executing with the same user's privileges.
6. **Electron safeStorage API evolution:** Electron's current docs mark the synchronous safeStorage methods as deprecated for newer Electron majors. The project is locked to Electron 44.4.3, so this was not refactored in this compatibility-focused patch. Revisit when upgrading Electron.

## Verification performed

| Check | Result | Notes |
|---|---|---|
| Direct JavaScript test suite | **161 passed / 0 failed** | `node --test tests/*.test.js` |
| JavaScript syntax | **Passed** | `node --check` over JS files in `electron/`, `scripts/` and `tests/` |
| Lockfile registry check | **Passed** | 853 resolved tarball URLs use `https://registry.npmjs.org`; required TypeScript lock entry present; npm security defaults unchanged |
| Secret-pattern scan of supplied source archive | **No matches found** | Checks common API-token/private-key formats and credential file extensions; not a guarantee against every possible secret format |
| TypeScript full typecheck | **Not verified** | Dependencies and installed type declarations are absent; invoking global TypeScript without project dependencies produced missing-module/type errors, not a valid project typecheck |
| Next.js production build | **Not run** | `node_modules` absent and npm registry unavailable |
| Electron packaging / installer | **Not run** | Requires installed dependencies and platform build tools/signing setup |
| Runtime IPC/CSP/UI integration | **Not run** | Source and unit-test checks only; needs a real Electron launch |
| Actual listening-port scan | **Not run** | Source review found no intended production HTTP listener; dev/standalone Next commands bind to `127.0.0.1`. OS-level verification must be performed on the built app on each target platform |
| Full penetration test | **Not performed** | This was source review plus targeted tests, not an external red-team assessment |

## Release checklist — required before publishing

- [ ] Refresh dependencies to patched versions and update the lockfile from the official npm registry.
- [ ] Run `npm ci` in a clean environment.
- [ ] Run `npm run typecheck` and the complete `npm test` command.
- [ ] Run the production Next.js build and Electron Builder packaging for each target OS.
- [ ] Launch the packaged app and verify API key add/save/reveal/copy/edit/delete, AI provider calls, database migration, backup recovery and existing major workflows.
- [ ] Verify first-launch migration against a copy of a real pre-patch userData folder; retain a separate backup before migration.
- [ ] Use OS tools (e.g. Resource Monitor/PowerShell on Windows or `lsof` on macOS/Linux) to confirm the packaged app opens no unintended listening ports.
- [ ] Verify CSP, IPC sender checks and external-link handling in the packaged runtime.
- [ ] Configure platform code signing and notarization where applicable; keep private signing material outside the project archive.
- [ ] Scan the final installer and its extracted app resources for environment files, credentials, local databases, debug logs and signing material.
- [ ] Perform a scoped penetration test against the final packaged build and document any accepted residual risks.

## Scope and limitation statement

This report describes only what was visible in the supplied source archive and what could be executed in this environment. It does not certify the user's computer, firewall, router, OS, antivirus, external AI providers, or runtime network state. No security result can guarantee that an application is impossible to compromise. The original source ZIP remains separate and unchanged.
