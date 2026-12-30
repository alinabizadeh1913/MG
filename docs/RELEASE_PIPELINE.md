# Windows Release Pipeline

MARGYN's Windows release command is:

```powershell
npm run desktop:win
```

The pipeline is deliberately fail-fast. It performs these steps in order:

1. Validate the npm registry configuration and every `resolved` tarball URL in `package-lock.json`.
2. Remove generated build output and stale TypeScript build metadata.
3. Run the project's locally installed TypeScript compiler with `--noEmit` (this includes the project's `.ts` and `.tsx` files selected by `tsconfig.json`).
4. Print source statistics. This step is informational and does not affect release validity.
5. Run `npm run electron:build:win` (Next.js production build followed by `electron-builder --win`).
6. Stage and commit changes only after the complete Windows build succeeds and only when the folder is a Git worktree.

A TypeScript failure stops the release before the Electron builder and before any Git commit. The release script never downloads a TypeScript compiler through `npx`; it uses the version installed from `package-lock.json`.

## npm registry and npm 12 compatibility

The project `.npmrc` keeps the canonical lockfile origin on the official npm registry:

```ini
registry=https://registry.npmjs.org/
```

Every `resolved` URL in `package-lock.json` remains canonical (`https://registry.npmjs.org`). This keeps npm 12's `allow-remote` security gate enabled and prevents origin-mismatch errors. For networks where npmjs package downloads are slow or time out, install through the tested ParsPack mirror **without rewriting the committed lockfile**:

```powershell
npm ci --include=dev --registry=https://mirror.abrha.net/repository/npm/ --replace-registry-host=npmjs --prefer-offline --fetch-retries=3 --fetch-timeout=300000
```

`--replace-registry-host=npmjs` makes npm substitute the official npm host at fetch time; `package-lock.json` continues to use the canonical npm URLs. Do not use `--allow-remote=all` or rewrite lockfile URLs to a third-party host. Verify the committed lockfile before releasing:

```powershell
npm run verify:lockfile
```

`verify:lockfile` checks every locked tarball origin, package metadata/dependency alignment, the project `.npmrc`, and the presence of the locked TypeScript compiler.

## First-time setup

Install the exact locked dependencies, including development dependencies. In networks where npmjs is unreliable, use the ParsPack mirror command above. Keep `node_modules` between releases; `npm ci` is only needed for a clean install or after dependency changes.

After npm dependencies are installed, prefetch the exact pinned Electron binary. The standard Electron installer is attempted first. If its Node.js downloader fails (for example, `TypeError: fetch failed`), MARGYN automatically falls back to Windows `curl.exe` and PowerShell extraction. It tries Huawei Cloud first and then the documented npmmirror Electron mirror. The Windows x64 artifact for Electron 44.4.3 is checked against a pinned SHA-256 before extraction:

```powershell
npm run electron:install
```

The bootstrap verifies the exact release SHA-256 and stores the unpacked runtime under `node_modules/electron/dist`; it also writes Electron's standard `path.txt`. `npm run electron:dev` and Windows/macOS build commands automatically perform this preflight if the runtime is not yet cached. No npm dependency is added for the fallback: it uses Windows `curl.exe` and `Expand-Archive`. The project `.npmrc` contains only npm settings; obsolete `electron_mirror` keys are not stored there because npm 12 warns about unknown project config keys. Mirror configuration belongs to the Electron bootstrap environment instead.

Run the standalone type check at any time:

```powershell
npm run typecheck
```

Then run the release:

```powershell
npm run desktop:win
```

Do not set `NODE_ENV=production` during `npm ci`; TypeScript and Electron Builder are development dependencies required by the release pipeline.

## Failure behavior

- If the lockfile contains a non-canonical tarball URL or an incompatible registry override, the pipeline stops before cleaning or building and prints the offending package path.
- If the TypeScript compiler is missing, the pipeline stops and instructs the developer to install the locked dependencies.
- If TypeScript reports any error, no production build is started and no commit is created.
- If Next.js or Electron Builder fails, the full captured output is saved to `release-build.log`; no commit is created.
- Git identity, hooks, or repository availability do not invalidate an already successful installer build; a warning is printed if the post-build commit cannot be created.
