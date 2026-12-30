# MARGYN 10.6.0 — engineering and verification report

This release is NOT fully verified against the 10.6.0 specification. It was prepared without
node_modules, network access, Electron or Windows.

## Changes
See CHANGELOG.md. Persistent per-account partitions (`persist:margyn-external-ai-<id>`), the
OS-encrypted session-cookie vault, staged restore with rollback and Chromium background
throttling already existed in 10.2.12 and were kept.

## Test results (Node 22, `node scripts/run-tests.js`)
| Tree | Tests | Pass | Fail |
|---|---|---|---|
| 10.2.12 as received | 415 | 411 | 4 |
| 10.6.0 | 421 | 417 | 4 |

The same four fail in both: `brand-color-lock` and `wordmark-shine` (postcss missing), `ai-db`
(sql.js missing), and one AI Bridge Lesson validation assertion (not investigated).
`ai-ui.test.tsx` was skipped (jsdom missing). New tests use fake Electron sessions and views.

## Not run
| Item | How to run it |
|---|---|
| TypeScript typecheck | `npm ci`, then `npm run typecheck` |
| Full test suite | `npm test` |
| Real Electron backup round trip | `node tests/e2e/run-backup-e2e.js` |
| Windows build and installer metadata | `npm run electron:build:win` on Windows |
| CPU/GPU/RAM benchmarks | set `MARGYN_PERF_LOG=1`; compare `perf-log.csv` with the same sites and accounts |
| Real sign-in, restart, uninstall/reinstall, restore | manual, see below |

No performance improvement is claimed: nothing was measured, and rendering behaviour was not changed.
The log does not measure load time or tab-switch latency, and 10.2.12 does not have it, so a
before/after comparison needs the same logger added to the old build.

## Manual acceptance check
1. Create two accounts and sign in to the same site with different logins.
2. Restart MARGYN. Both should stay signed in, each with its own login.
3. Export with a passphrase, uninstall, reinstall, restore.
4. Check both accounts again. Clear one; the other must stay signed in.

## Known limits
- Partitioned (CHIPS) cookies are not in backups. Some sites may ask for sign-in again.
- Background service workers are not stopped during export. The changed-file check detects
  writes during the copy, but it is not a true atomic snapshot.
- A site may expire or revoke a restored session, for example on a different computer.
- HTTP and GPU caches are not backed up. Service-worker Cache Storage is.
- Inactive tabs stay loaded, so memory grows with open tabs. Unloading them would lose page
  state; measure before deciding.

## Security notes
Passphrase is enforced in the main process. The backup header (including the source folder used
to rewrite library paths) is not authenticated. The existing `disable-renderer-accessibility`
switch turns off screen-reader support; it was left as found. This was a targeted review of the
External AI and backup code, not a full audit.
