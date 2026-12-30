# Core DB Transaction Recovery and AI Assistant Tabs

## Database changes

- `runInTransaction` treats rollback as best-effort when SQLite has already ended the transaction. The specific `no transaction is active` rollback error is ignored so it cannot obscure the original operation failure; unexpected rollback errors are still reported.
- Added `setSettings`, which stores a group of settings using one atomic multi-row SQLite UPSERT followed by one durable database flush.
- `setSetting` now delegates to the batch writer. A single SQLite UPSERT is atomic without an explicit `BEGIN` / `COMMIT` wrapper.
- Open-tab state and the active tab ID are now persisted together, avoiding two separate transactions and two separate disk flushes on each tab-state update.
- Open-tab persistence failures are caught and surfaced through MARGYN's existing save-error notification instead of becoming unhandled promise rejections.

## AI Assistant navigation changes

- AI Assistant section tabs now use equal-width grid columns across the full tab-bar width.
- The gap is balanced and responsive to the panel width.
- Narrow panels use a compact stacked icon/label layout; wider panels keep the horizontal icon/label layout.
- Existing sections (including Providers) remain available and share the width equally.

## Verification

- All JavaScript tests: 257 passed, 0 failed.
- New regression tests cover rollback-error handling, batched settings persistence, open-tab state wiring, and full-width responsive AI tabs.
- SQLite batch UPSERT behavior was smoke-tested against an in-memory SQLite database.
- TypeScript parser reported no syntax diagnostics for the edited TypeScript/TSX files.
- Full TypeScript typecheck and production/Windows build were not run because project dependencies are not installed in this environment.
