# MARGYN v8.4.0 security audit

A source review with targeted tests, not a penetration test. No software can be guaranteed unhackable, and provider enforcement is outside the app's control.

## Threat model
Assets: API keys, billing mode, chats, documents. Untrusted input: imported .margyn projects, PDFs, ZIPs, web search results, model output. Attack surfaces: renderer HTML sinks, the preload/IPC bridge, file-path IPC, outbound requests, dependencies.

## Findings and fixes
| Severity | Component / scenario / cause | Fix | Compatibility | Test |
|---|---|---|---|---|
| High | NoteModal: a crafted project's note was set as innerHTML; CSP allows inline handlers, so script could reach the bridge and saved keys | Allow-list sanitiser on load and save | Editor formatting kept; unknown tags unwrapped, remote images removed | Chromium hostile-input test; wiring test |
| Medium | AI IPC channels (keys, billing mode, generation) skipped the sender/frame check | Registered through the same checked handlers | None seen | runtime setup; wiring test |
| Medium | Authenticated provider requests followed redirects, which can forward key headers to another host | `redirect: "error"` | A provider that redirects its API now fails visibly | ai-reliability |
| Low | No permission handler | Deny all but fullscreen and clipboard write | New browser features need adding | wiring test |
| Low | Retries could resend timed-out requests or ignore long Retry-After | Fixed | Fewer automatic retries | ai-reliability |

## Already sound (reviewed, unchanged)
contextIsolation, sandbox, no nodeIntegration or webview, devTools off, navigation locked, external links limited to public http(s) or an allow-list, DPAPI-backed key vault, secret scrubbing in errors, custom endpoints HTTPS or loopback only, ZIP size/entry limits.

## Residual risks
- The "Personal key magazine" returns saved keys in plain text to the renderer by design. Any future XSS could read them. Consider removing it, or require re-entry to reveal.
- CSP keeps `script-src 'unsafe-inline'` (needed by the static export).
- pdf:read-path and project:read-from-path accept any path with the right file type from the trusted renderer.
- Key rotation on rate limits spreads load over your assigned keys. Check your providers' terms; assign one key if unsure.
- Prompt injection: PDF and web content reach the model as text. The model has no access to privileged operations, but its answers can still be misled.
- The Windows build is unsigned (signExecutable false).
- Database files are not encrypted at rest.

## Dependencies
`npm audit fix` (no --force) changed only package-lock.json: 34 -> 14 findings. Production tree: 2 remain (postcss nested inside next; next itself flagged through it). They concern build-time CSS processing; the app ships a static export. The rest are build tooling (tar, esbuild dev server, minimatch, semver). Fixing them needs major upgrades; not done.

## Recommendations
Sign the installer, review the key magazine, move to newer next/electron-builder in a separate tested change.
