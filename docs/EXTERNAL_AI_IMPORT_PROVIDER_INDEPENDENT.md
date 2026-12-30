# External AI Import — Provider-Independent Engine (MARGYN v8.4.0)

## Goal
External AI Bridge Import (`Ctrl+Shift+L` / `Ctrl+Shift+Q`) is fully independent of
Providers, API keys, models, HTTP, and the internal generation engine. Internal AI
Generation is unchanged and still requires a configured provider.

## Architecture
| Path | Provider | Network | Entry |
|------|----------|---------|-------|
| Internal generation (`Teach me` / generate) | Required | Yes | `LessonWorkspace` / `QuizWorkspace` → `services.ts` → `client.ts` → Electron AI engine |
| External import (clipboard) | **Never** | **Never** | `AiPanelHost` shortcut → `AiBridgeController.importContent` → `bridge.ts` → DB store |

`importContent` always stores `provider: null` and `model: null`. Clipboard is read
only through `ai:bridge-read-clipboard` (local OS clipboard). Errors that mention
provider/network language are sanitized on this path.

## Parsing (`src/ai/bridge.ts`)
- **Lesson**: Markdown preserved end-to-end. Missing heading is a **warning**, not a hard reject.
- **Quiz JSON**: Native MARGYN schema; partial acceptance (valid questions kept when siblings fail).
- **Quiz Markdown**: Numbered questions; options A–D / الف–د / 1–4; answer phrases in EN/FA.
  Correct answers are **never guessed** from option order. Missing/invalid labels force review.
- Returns `{ questions, errors, warnings, needsReview, title? }`.

## Session binding
Last export session is used as soft context only. Import always attaches to the
currently open PDF page. A mismatched export session produces a note in the preview,
not a hard failure.

## Preview
`window.confirm` shows title/body, validation warnings, and review notes before
any database write. Cancel → "Import cancelled."

## Storage
Uses existing `store.createResult` / `createResultWithQuestions` into the main AI
database scopes (`lessons` / `quizzes`). Meta flags: `externalImport: true`,
`importWarnings`, `importErrors`, `needsReview`.

## Shortcuts (unchanged)
- `Ctrl+L` / `Ctrl+Q` — export Bridge ZIP
- `Ctrl+Shift+L` / `Ctrl+Shift+Q` — external import

## Tests
`tests/ai-bridge.test.ts` — JSON/Markdown/Persian/partial acceptance/no-guessing/
provider-surface guard. Run via `npm test` (or the esbuild bundle path used in CI).
