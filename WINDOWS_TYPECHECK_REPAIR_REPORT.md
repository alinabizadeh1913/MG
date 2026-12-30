# MARGYN 10.6.0 — Windows TypeScript Typecheck Repair

## User-reported diagnostics

The Windows `npm run typecheck` output contained three TS2322 errors:

- `StudyVisibilitySettings.tsx` lines 178 and 188: a function accepting `force?: boolean` was passed directly as a React button click handler, whose first argument is a `MouseEvent`.
- `studyVisibilityGuard.ts` line 31: the PBKDF2 `salt` was typed as `Uint8Array<ArrayBufferLike>`, which is not accepted as a Web Crypto `BufferSource` by the project's TypeScript 5.9.3 DOM typings.

## Repairs

### React click handlers

Changed both direct handlers from `onClick={closeDialog}` to `onClick={() => closeDialog()}`. The click event is no longer forwarded as the optional boolean `force` argument. Existing intentional calls `closeDialog(true)` during successful form submission remain unchanged.

### PBKDF2 salt

`derive()` now copies the input salt into an owned `ArrayBuffer` and passes that buffer to `crypto.subtle.deriveBits`. This guarantees an `ArrayBuffer`-backed `BufferSource`, including when the original typed array's backing-store type is `ArrayBufferLike` / potentially `SharedArrayBuffer`. Salt bytes, iteration count, hash algorithm, derived key length, and persisted record format are unchanged.

## Verification

| Check | Result |
|---|---|
| Study Visibility/fullscreen regression suite | 6 / 6 passed |
| Isolated `studyVisibilityGuard.ts` TypeScript check (available global TypeScript 5.8.3) | Passed |
| PBKDF2 create/verify runtime check | Passed; correct password accepted and incorrect password rejected |
| ZIP archive integrity | Passed |
| Full `npm run typecheck` using project TypeScript 5.9.3 | Not run in this environment because `node_modules` is absent |
| Full project test runner | Not run because the required `esbuild` dependency is absent |

The two reported TS2322 causes have been corrected in source. The complete dependency-backed project typecheck should be rerun in the user's Windows project after dependencies are installed.
