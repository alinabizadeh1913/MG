# Backup, restore and account persistence (10.6.0)

## Where
The "Backup & Restore" panel is at the bottom of Settings and of AI Assistant settings.

## Included
- Core and AI databases (and their backups), saved document library, active PDF, app preferences and
  External AI account/profile metadata.
- API keys and the project key, protected and re-encrypted for the destination machine where supported.
- Per-account Chromium profile data is included recursively: Local Storage, IndexedDB, Service Worker
  databases and Cache Storage, File System/OPFS, QuotaManager/Storage metadata, Shared Storage, caches,
  Preferences and future on-disk backends under each `Partitions/margyn-external-ai-<id>` directory.
  Chromium's process lock files are excluded.
- The `Network/Cookies` SQLite database and its journal/WAL sidecars are not opened as files because
  Chromium keeps that database locked for the lifetime of its Session (the source of the Windows `EBUSY`
  failure). Instead, each account's complete cookie objects are snapshotted through Electron's
  `session.cookies.get()` API and written as dedicated backup entries. The app's OS-protected per-account
  cookie vault (`external-ai-session-cookies`) is also included.
- Cookie objects retain their full metadata, including `partitionKey` when Chromium exposes it. Electron
  44's public `cookies.set()` API has no documented `partitionKey` parameter, so partitioned cookies are
  retained in the encrypted restore vault instead of being downgraded to ordinary cookies. Such cookies
  may require provider re-authentication after restore until Electron exposes a safe replay API.

## Exclusions and limits
- Active Chromium process lock files and symbolic links are not copied. Their paths and exclusion reasons
  are recorded in backup metadata. The cookie SQLite files are explicitly covered by the Electron cookie
  snapshot rather than treated as omitted profile data. Other unsupported filesystem entries are reported.
- Files outside MARGYN's managed data and account-partition folders (for example original PDFs or exported
  `.margyn` files stored elsewhere) are not included.
- Unsaved editor text or transient website state that exists only in a live renderer's memory is not guaranteed
  to be recoverable. Save or submit drafts before running a manual backup.
- Providers can expire or revoke sign-in tokens independently; a restored account may still ask you to sign in.
- If Chromium does not expose a partition key through its public cookie API and a provider uses a short-lived
  CHIPS session cookie, the profile database is preserved, but the app cannot promise a separate cookie-vault
  replay of that cookie through the current Electron API. Re-authentication may be required in that edge case.

## Encryption and integrity
- Encrypted export remains the default and requires a passphrase of at least 8 characters. It uses scrypt
  plus AES-256-GCM, with the full header/manifest authenticated as associated data for every entry.
- An explicit **Save backup without a password** option creates a readable, unencrypted JSON backup. It
  includes API keys, website cookies and sign-in data; anyone who obtains the file can read those secrets.
  This mode must only be used when the file can be stored privately. Both encrypted and unencrypted backups
  can be restored; encrypted restores require the original passphrase.
- The absolute source `userDataDir` path is stored in the metadata entry. It is protected by AES-GCM in an
  encrypted backup and is visible in a password-free backup.
- Export closes owned External AI page renderers, waits for Electron to report them destroyed, and requires
  running Service Workers to become idle. If a page cannot be closed or workers cannot be verified idle, the
  export stops and reports the problem. It then flushes account storage/cookies and the encrypted cookie vault.
- Chromium profile files are copied to a temporary backup (encrypted unless password-free mode was explicitly
  selected). The source file catalog is rescanned and every copied file is checked with SHA-256; changed,
  missing or unreadable data aborts the export. Cookie objects are stored as dedicated entries. Up to three
  attempts are made for detected profile changes. The final backup replaces the destination only after the
  temporary file is complete and synced.
- This process is deliberately fail-safe, but it is not an operating-system atomic snapshot of all Chromium
  databases. Electron does not expose a general API to freeze every Chromium storage writer. The app closes its
  owned pages, checks Service Worker idleness, flushes exposed stores and rejects detected changes rather than
  claiming an absolute atomicity guarantee.

## Shutdown and session behavior
- Closing MARGYN waits for External AI pages to close, Service Workers to become idle, and all known account
  storage/cookie flushes to finish. Individual failures are surfaced instead of being reported as success.
- The wait is bounded to 15 seconds. If completion cannot be verified, MARGYN asks whether to keep the app
  open or quit anyway; keeping the app open is the default.
- Account partition names and account isolation are unchanged. Existing `backgroundThrottling: true` behavior
  remains enabled. No automatic hibernation/unload is performed: closing a third-party renderer can lose
  drafts or in-memory page state that Chromium storage does not contain.

## Optional performance logs
Set `MARGYN_PERF_LOG=1` before launching MARGYN to write opt-in CSV files in the application data folder:
- `perf-log.csv`: CPU and working-set memory samples for Electron processes, with the current open AI-tab count.
- `perf-gpu-log.csv`: GPU process CPU and working-set memory (not GPU-engine utilisation).
- `perf-events.csv`: navigation-load and native-view activation timing hooks. These do not represent a full
  click-to-paint or end-to-end tab-switch latency benchmark. No performance gains are claimed without a
  repeatable before/after run on the target machine.

## Restore and tests
Restore is staged and applied at next launch. Replaced data is moved to `pre-restore-*` and is not deleted
automatically. Legacy unencrypted backups can be restored for compatibility.

Run the project's automated test command with its locked dependencies installed. The focused backup and
External AI tests can also be run directly with Node's test runner. Real Electron sign-in, restart, Windows
uninstall/reinstall and production-installer tests require the corresponding runtime and target environment;
they are not established by unit tests alone.
