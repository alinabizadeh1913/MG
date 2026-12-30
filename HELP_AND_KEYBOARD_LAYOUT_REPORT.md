# MARGYN 10.2.7 — English Help Center and Layout-Independent Keyboard Report

## User-visible changes

- Replaced the previous 20-step Help tour with 8 concise English steps. Every heading, paragraph, button, accessibility label, instruction, and in-guide illustration label is English; the modal uses left-to-right layout.
- The 8 steps cover Home and first use; PDF Reader, tabs and Split View; annotations, Page Notes, Margin and Canvas; Focus Sessions, History's seven-day page-total lock and Library; AI Assistant, Lesson, Quiz and Chat; Providers, Models and External AI accounts; AI Bridge and Page Audio Player; Settings, keyboard shortcuts, backup and restore.
- The guide supports direct chapter selection, progress, Previous/Next/Finish, Right Arrow for Next, Left Arrow for Previous, Home/End navigation, and Escape to close.
- Shortcut normalization now prefers the physical keyboard position (`KeyboardEvent.code` / Electron `input.code`) for letters, digits, punctuation and Numpad keys. A physical U key therefore stays `u` while the active layout displays English `u`, Persian `ط`, Arabic `ع`, or another localized glyph.
- Left and right Ctrl/Shift keys produce the same aggregate modifier state. DOM shortcuts, ShortcutInput recording, Electron raw-key fallback and native External AI AI Bridge interception share the same normalization rules.
- Named keys keep semantic identities; for example, Delete remains Delete when a tablet driver reports its physical code as `NumpadDecimal`.

## Verification results

| Check | Result |
|---|---:|
| Complete dependency-free JavaScript test suite | 334 / 334 passed |
| Targeted Help, External AI, Player and keyboard-layout tests | 47 / 47 passed |
| Renderer physical-key normalizer runtime cases | 10 / 10 passed |
| Strict TypeScript check for `src/lib/keys.ts` | Passed |
| HelpCenter TSX syntax transpilation | Passed |
| HelpCenter English-only source scan | No Persian/Arabic characters found |
| Electron and test JavaScript syntax checks | Passed |
| npm lockfile registry verification | Passed |
| ZIP archive integrity | Verified after packaging |

## Environment limitations

The supplied source archive does not include `node_modules`. The dependency-backed TypeScript test bundle, full-project TypeScript typecheck, Next.js production build, live Electron test on Windows keyboard hardware, and Windows installer build could not be run here. The dependency-free JavaScript suite and isolated renderer normalizer runtime tests passed, but they do not replace a real Windows/Electron verification.

## Files updated in this release

- `src/components/HelpCenter.tsx`
- `src/lib/keys.ts`
- `electron/externalAiBrowser.js`
- `tests/help-center.test.js`
- `tests/external-ai-browser.test.js`
- `tests/keyboard-layout-shortcuts.test.js`
- `tests/player-audio-release-workflow.test.js`
- `package.json`
- `package-lock.json`
- `CHANGELOG.md`
- `SHA256SUMS.txt`
