# MARGYN AI real-response test patch

## Changes
- Preserved the existing `Test connection` behavior: it checks the provider model catalogue only.
- Added a separate, explicit `Test real response` action for the currently selected provider and model.
- The new action sends one short, non-streaming generation request through the same Electron main-process AI engine used by chat.
- The UI asks for confirmation because the request may consume provider quota or incur charges.
- The result reports success only after non-empty generated text is returned; failures use the normal AI error mapping.

## Validation performed
- `node --check electron/ai/ipc.js`: passed.
- `node --check electron/preload.js`: passed.
- Full automated tests could not run: dependencies are not installed (`esbuild` is missing).
- TypeScript check could not complete because project dependencies/types are absent (`next`, `react`, `drizzle-kit`, etc.).
- No Windows build, installer test, or live provider/API-key test was performed.

This is a source patch, not a release-approved Windows build. The real-response test can verify a configured account/model when run by the user, but cannot guarantee every third-party provider or model will always remain available.
