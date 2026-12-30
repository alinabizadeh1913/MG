# MARGYN v10.2.12 — Study Protection & Fullscreen Release Report

## Included changes

### Password-protected Study Protection override
- Added a Global Settings card immediately before Backup & Restore.
- The default remains disabled, preserving MARGYN's anti-page-counting study experience.
- The optional mode displays the current PDF page number and a five-page neighborhood (current page, up to two previous, and up to two next pages) as compact thumbnails in the focused Reader pane only.
- The password policy requires at least eight characters with uppercase English, lowercase English, and a digit.
- Passwords are stored as salted PBKDF2-SHA-256 records (210,000 iterations, 16-byte random salt, 256-bit derived key); plaintext passwords are not stored.
- First activation sets a password. Subsequent activation requires the existing password. Disabling does not require the password. Changing the password requires the current password. There is intentionally no recovery/reset workflow.
- Thumbnail generation is sequential and low-resolution, keeps only JPEG data URLs, and bounds its cache to nine entries. Background/unfocused Reader panes do not render thumbnails. Navigation through the strip honors the Reader's existing backward-navigation/focus restrictions.

### External AI workspace fullscreen
- Added a square fullscreen toggle immediately to the right of the account actions button.
- The External AI workspace is portalled to the app content root so it covers the app's internal navigation while retaining its own Home/account/tab bar.
- The native Electron WebContentsView is resized to the full workspace width in this mode.
- The mode exits with the toolbar toggle or Escape. Escape is forwarded from a focused native WebContentsView to the renderer.

### Whole application fullscreen
- F11 toggles native `BrowserWindow` fullscreen, which hides the Windows taskbar and OS window chrome as supported by Electron/Windows.
- F11 is handled in both the main renderer WebContents and native External AI WebContentsViews so the shortcut still works when an embedded website owns focus.
- Browser-only development falls back to the DOM Fullscreen API. Hardware Fn+F11 is handled when the keyboard/OS emits the F11 key event.

## Validation performed
- All plain JavaScript test files: **350/350 passed** (`node --test tests/*.test.js`).
- Targeted suite for External AI, keyboard shortcuts, Help Center, Player release workflow, and the new Study Protection/Fullscreen integration: **67/67 passed**.
- Password guard compiled independently with the globally available TypeScript compiler and exercised in Node: **12/12 runtime assertions passed**, including validation, successful/failed verification, malformed record rejection, no plaintext storage, and unique salts.
- TypeScript/TSX syntax parser: **146 files, zero syntax diagnostics**.
- `node --check`: Electron main process, External AI browser process, preload, and release script passed.
- `package.json` and `package-lock.json` version metadata match at **10.2.12**.
- Archive integrity is checked with `unzip -t`; source files are stored at the ZIP root without an additional version-named directory.

## Not verified in this environment
- Full `npm run typecheck`, Next production build, Electron packaging, and live Windows taskbar/fullscreen behavior were not run because project dependencies (`node_modules`) are not installed in this runtime. The syntax parser and targeted runtime tests are not a substitute for the full TypeScript semantic check or a Windows Electron smoke test.
- Fn+F11 behavior depends on the laptop/keyboard firmware delivering F11 to Windows; MARGYN handles the F11 event whenever the OS emits it.
