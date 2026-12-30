# MARGYN v10.2.4 — Integrated Help Center Release Report

## Scope delivered

- Added a Help (`?`) control immediately to the right of the version chip in the topmost Electron title bar.
- Added a full-viewport dark overlay/dialog, rendered through the shared `ModalPortal`, above the application workspace.
- Added a Persian, step-by-step guide with 20 chapters grouped into five learning areas:
  1. Getting started and Home
  2. Reader, tabs, annotation tools, Page Notes, and Canvas
  3. Focus Sessions, History and the seven-day stats delay, and Library/projects
  4. AI Assistant, Lesson, Quiz, Chat, Providers/Models, External AI accounts, AI Bridge, and Page Audio Player
  5. Settings, appearance, shortcuts, Backup and Restore
- Each chapter contains explanatory text, practical steps/tips, and an original schematic UI illustration built from application components and icons. The guide explicitly labels these illustrations as schematic examples rather than the user's live content.
- Added chapter navigation, progress indicator, direct chapter selection, previous/next, keyboard navigation (arrows, Home, End, Escape), focus handling, and responsive navigation for smaller windows.
- The active theme and accent color are inherited from MARGYN design tokens.
- Opening the guide suppresses application shortcuts while it is open and hides native External AI `WebContentsView` surfaces so the dark backdrop and guide cover the entire app.
- Updated the visible title-bar version and package metadata to `10.2.4`.

## Content coverage

The guide explains Reader navigation and zoom, tabs and Split View, annotation/highlight tools, Page Notes and Margin, Blank Page/Infinite Canvas, Focus Sessions and Timer, the seven-day History visibility lock, Library and project files, AI Assistant workflows, Lesson and Quiz, source-aware AI Chat, API Providers and Models, FREE_ONLY caveats, External AI account separation, AI Bridge ZIP workflows and shortcuts, the Page Audio Player and its per-page storage/controls, appearance and shortcut settings, and backup/restore/reset precautions.

Shortcut values are described as defaults and the guide points users to Settings → Keyboard Shortcuts to customize them.

## Verification

- Focused Help Center tests: **4 passed / 4 total**.
- TypeScript/TSX syntax transpilation for all four modified UI/provider files: **all passed** (`HelpCenter.tsx`, `AppShell.tsx`, `ShortcutProvider.tsx`, `ExternalAiBrowser.tsx`). This is syntax validation, not a full project typecheck.
- Full JavaScript test suite, current source: **305 passed / 313 total; 8 failed**.
- Baseline full JavaScript suite: **291 passed / 299 total; 8 failed**.
- The same eight pre-existing tests fail in both baseline and current source, with identical test names; no new failing test was introduced by the Help Center work.
- ZIP integrity checked with `unzip -t`.

## Environment limitations

The workspace does not contain `node_modules`, so a full Next.js build, project-wide `tsc --noEmit`, Electron runtime test, and Windows/macOS installer build could not be run here. The delivered artifact is the complete project source archive, not a compiled installer. The native External AI occlusion, title-bar interaction and focus behavior are validated by code-path tests/static checks, but should also be exercised in the actual Electron window on the target OS.
