# Electron Runtime Installation (Windows)

MARGYN pins Electron through `package-lock.json`; the runtime ZIP is a separate binary artifact and is not included in the npm package itself.

## Normal setup

```powershell
npm run electron:install
```

The bootstrap first invokes Electron's own installer using the configured Huawei Cloud mirror. If the Node.js downloader fails (including `TypeError: fetch failed`), MARGYN uses a Windows-native transport fallback:

1. `curl.exe` downloads the exact `win32-x64` ZIP from Huawei Cloud.
2. If that mirror fails or returns an invalid archive, the same exact artifact path is tried on the documented npmmirror Electron mirror.
3. The ZIP is checked against the pinned Electron 44.4.3 Windows x64 SHA-256 (`790a355b684d5c7cc8dc3cdd8c4cca7c4b2d054685427c7554a956879a82e70b`). A mismatch is never extracted.
4. PowerShell `Expand-Archive` extracts the verified archive into a staging directory. MARGYN checks for both `electron.exe` and `resources/electron.asar`, then installs the directory atomically and writes Electron's `path.txt` pointer.
5. The unpacked runtime is cached under `node_modules/electron/dist`; later Dev/Build runs skip the download.

No new npm dependency is required for this fallback. It uses the Windows-provided `curl.exe` and PowerShell.

## Retry after a failed attempt

```powershell
npm run electron:install
```

If the native download fails but the fallback also fails, inspect the output for the failing mirror and curl exit code. The temporary, unverified archive is deleted and never extracted.

## Configuration notes

- npm package downloads remain controlled by `.npmrc` and the package lockfile registry.
- Electron runtime mirrors are configured by `scripts/electron-bootstrap-utils.js` and `ELECTRON_MIRROR`; they are not npm registry tarballs.
- Do not add legacy `electron_mirror` or `electron_custom_dir` keys to `.npmrc`; npm 12 reports them as unknown project configuration.
- Do not disable checksum verification or npm's remote-package security settings to work around a network failure.

## Verification scope

The bootstrap unit tests verify mirror URLs, the pinned checksum, SHA-256 calculation, fallback wiring, ZIP extraction checks, and npmrc cleanliness. The actual 158 MB runtime download and PowerShell extraction must be verified on the target Windows machine because network access and Windows utilities are environment-specific.
