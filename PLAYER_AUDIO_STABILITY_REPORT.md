# MARGYN Player Audio Stability Report — v10.2.1

## Problems found in the prior Player

1. Every player open copied the complete audio file through Electron IPC and then copied it again into a renderer Blob. This increased startup latency and memory use, especially for large audio files.
2. The progress UI relied primarily on the browser's low-frequency `timeupdate` event, so the scrubber visibly advanced in jumps rather than tracking the media clock smoothly.
3. The end handler reset React state only; it did not reset the media element's own `currentTime`.
4. Seek controls used a stale UI state path and the slider could be updated by time events while the user was dragging it.
5. The visible controls had no connected playback-rate selector; volume changes were not consistently reapplied when the source was changed.

## Changes in v10.2.1

- Added a token-scoped `margyn-audio://` protocol. The renderer receives an opaque, expiring playback URL; the main process resolves it to the managed project/page file.
- Added streaming file responses with `Accept-Ranges`, `206 Partial Content`, `Content-Range`, `HEAD`, suffix/open-ended ranges, and `416` handling. Audio bytes are no longer copied wholesale to the renderer in the normal desktop path.
- Progress now follows the actual `HTMLAudioElement.currentTime` with an animation-frame loop while playing, with native media events as fallbacks. The loop is stopped on pause, end, page change and unmount.
- Seek buttons calculate from the media element's current position and move exactly ten seconds. Slider drag is protected from time-update feedback, and seeking is disabled until duration metadata is available.
- Playback speed is applied live to `playbackRate` (0.5×–2×) and pitch preservation is enabled where supported. Volume is applied live to `volume` and displayed as a percentage.
- End-of-track resets both the media element and progress UI to zero.
- Added CSP verification for the new media scheme and tests for byte-range streaming, unknown tokens, range failures, managed-file lookup and Player wiring.

## Verification

- Focused Player / storage / protocol / CSP / security tests: **30 passed, 0 failed** (latest rerun).
- Full JavaScript test suite: **297 passed, 8 failed, 305 total**.
- Baseline ZIP before these changes: **291 passed, 8 failed, 299 total**.
- The eight failing test names are identical in the baseline and updated project, and concern pre-existing unrelated AI modal/browser-view/UI assertions. No Player/audio test failed.
- JavaScript syntax checks passed for the changed Electron main, preload, store and protocol files.
- The complete TypeScript check and Electron/Next production build could not be run in this working environment because `node_modules` (including React, Next, Electron and esbuild) is not present. The global TypeScript compiler reports missing project dependencies and ambient types; this is an environment limitation, not a clean typecheck result.
- No interactive Electron runtime/audio-device smoke test was possible in this environment. The protocol's streaming/range behavior was exercised directly in Node tests.
