# MARGYN 10.2.2 — Compact External AI navigation report

## UI changes

- Combined the two External AI navigation rows into one 44px toolbar.
- Order: Home, vertical divider, active account selector, vertical divider, active-account website tabs, Add account, account actions.
- The account selector opens a styled dropdown of all accounts. The selected account has a green check, and selecting another account uses the existing account activation path.
- The account name replaces the old Accounts caption. The duplicate account-name label at the right of the former lower row was removed.
- Add account and the existing rename/delete arrow menu remain on the right.

## Behavior and safety

- Each account's existing tabs remain bound to `tabsByAccount[activeAccountId]`; account switching does not merge or copy tabs.
- The selector closes on outside pointer interaction and Escape.
- Opening the selector marks the embedded native BrowserView as occluded, so it is hidden while the HTML menu is displayed.
- Existing tab ordering, close actions, account creation, rename, deletion, and account-scoped sessions are unchanged.

## Verification

- TypeScript transpile/syntax check: passed.
- Targeted structural checks: 11/11 passed.
- Full test suite and Next/Electron build: not run. The provided source directory does not include `node_modules`; `node scripts/run-tests.js` stops because the `esbuild` dependency is unavailable. No claim is made that a full application build succeeded.
