# MARGYN 8.4.0 — Saved Lesson / Quiz deletion update

## Behaviour

- Individual Lesson and Quiz deletion in Saved uses a simple Cancel / Confirm delete dialog. No confirmation text is requested for one item.
- Bulk deletion is restricted to a single document page at a time. The expanded page row exposes **Delete all on this page** and the confirmation requires the exact phrase `DELETE PAGE <page number>`.
- A page clear removes both Lessons and Quizzes owned by that page, irrespective of which Saved tab is currently selected.
- The operation is scoped by the active document's exact file path plus owner page. It does not delete content from another page or another document that happens to have the same page number.
- Dependent Quiz questions, attempts, and result-linked conversations/messages are deleted with their parent results.
- Page clearing is committed as a single batch per database scope and forces a durable database flush before the UI reports success. Single-item deletion also forces a durable flush.
- Legacy rows with a missing `anchor_page` are assigned using their saved metadata or first valid page, matching the Saved page ownership rules.

## Files changed

- `src/components/ai/LibraryView.tsx`
- `src/db/ai.ts`
- `tests/ai-db.test.ts`
- `tests/saved-page-deletion-ui.test.js`

## Validation

- TypeScript/TSX transpilation syntax check: passed for all changed TypeScript files.
- Saved deletion UI contract tests: 3/3 passed.
- Added an AI database integration test covering mixed Lesson/Quiz deletion, saved and temporary scopes, legacy owner-page fallback, associated Quiz data, and isolation of other pages/documents.
- Full database test suite and production build were not run in this environment because this extracted source bundle has no installed `node_modules` (`sql.js`, `esbuild`, React/Next dependencies are absent). Run `npm ci`, `npm test`, `npm run typecheck`, and the Windows packaged-app build in the release environment before shipping the executable.
