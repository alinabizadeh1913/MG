# Architecture notes (10.6.0)

**Sessions.** The account ID alone selects `persist:margyn-external-ai-<id>`. This partition naming
and account-isolation model are unchanged. Only the existing clear-storage, delete-account and
reset-data flows erase account storage. `backgroundThrottling: true` remains enabled.

**Ownership.** The main process owns live pages; the renderer owns what is drawn. Close-all is decided in
the main process from its own ownership map. `closeAllTabs()` (global) is used only by existing
shutdown/reset flows.

**Page lifecycle.** A top-level new-document navigation covers the view; `did-stop-loading` uncovers it.
A failed page stays hidden until it is retried or navigates again.

**Native layering.** The website view paints above all HTML. `useDomOverlayOpen` hides it while a dialog
or context menu exists. A new overlay type must be a portal dialog or carry `data-native-overlay`.

**Keyboard.** `keys.ts` (renderer) and `shortcutComboFromInput` (main) share one precedence rule.
`AiBridgeController` stays mounted on every panel tab; a module-level flag serialises export/import.

**Networking.** No proxy, DNS or TLS override: Chromium's system defaults apply.

**Profile backup coverage.** Backup walks every regular file below each application-owned account partition
rather than relying on a fixed Chromium directory allowlist. This captures current and future on-disk
backends such as QuotaManager and Storage metadata, Shared Storage, OPFS/File System, IndexedDB, Local
Storage, Service Worker/Cache Storage and other partition files. Chromium's `Network/Cookies` SQLite
database and sidecars are intentionally not opened as files because the active Session keeps them locked;
all account cookies are instead snapshotted through Electron's `session.cookies.get()` API. The app's
OS-protected cookie vault is included as well. CHIPS `partitionKey` values remain in the backup snapshot
and are not downgraded through Electron 44's public `cookies.set()` API, which has no documented
`partitionKey` parameter. Live Chromium lock files and symbolic links are not copied; their paths and
exclusion reasons are recorded in backup metadata. The account partition identity is unchanged.

**Backup integrity.** Encrypted backups (the default) require a passphrase and use scrypt plus AES-256-GCM.
The header/manifest is authenticated as GCM associated data for every encrypted entry. Password-free
backups are available only through an explicit opt-in and are readable plaintext, including API keys and
website sign-ins. The absolute source data path is encrypted in encrypted backups and visible in plaintext
backups. Files are copied to a temporary backup, then the profile file catalog and SHA-256 content hashes
are checked again before the final rename. A changing or unreadable profile aborts export; the application
does not silently produce a partial file.
This is a fail-safe quiesced file copy, not a claim of an OS-level atomic snapshot of all Chromium databases.

**Quiescence and shutdown.** Before backup/shutdown, owned page renderers are closed and observed until
Electron reports them destroyed; account Service Workers must report idle. If that state cannot be
verified within the bounded timeout, the operation fails rather than copying an unverified profile.
Each account's DOM-storage flush, cookie database flush and encrypted cookie-vault save reports errors
individually; `flushAllSessions()` propagates any failure. Shutdown and the post-restore relaunch wait up to 15 seconds for verified
flush completion and ask whether to keep MARGYN open or quit anyway if verification fails.

**Performance measurement.** Optional logging is disabled by default and enabled only with
`MARGYN_PERF_LOG=1`. It records process CPU/working-set samples, GPU-process CPU/working-set samples,
open AI-tab counts, navigation-load timings and native-view activation timings. The GPU-process values
are not GPU-engine utilisation, and the timing hooks are not a full user-visible tab-switch benchmark.
No measured performance improvement is claimed. No automatic tab hibernation/unload was added because
third-party page state may exist only in renderer memory; existing tab behavior is preserved.
