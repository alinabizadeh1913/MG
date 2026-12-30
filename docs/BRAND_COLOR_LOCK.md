# MARGYN Brand Color Lock

MARGYN has three fixed brand-entry surfaces plus two persistent brand identity elements whose accent hue is permanently locked to **Ink Navy `#2B5282`**:

1. Home / Welcome hero (`EmptyWorkspace`, `variant="home"`).
2. Empty Reader state (`EmptyWorkspace`, `variant="reader"`, used by `PdfViewer` when no PDF is open).
3. First-run Splash / Loading screen (`SplashScreen`).
4. The MARGYN logo button at the top of the primary sidebar (`AppRail`): its default border, hover/focus, pressed and selected treatments are also Ink Navy.
5. The MARGYN version badge (`v8.4.0`) beside the wordmark in the Electron title bar (`AppShell`): its text, border and tinted background inherit the same local Ink Navy lock.

These brand elements apply the local `.mg-brand-locked` scope (the title-bar version chip is a child of its locally locked brand group). It overrides the accent tokens and their derived surfaces, borders, text colours, button fills, and glow tokens without changing the global theme.

The sidebar logo button applies `.mg-brand-locked` locally, so its own border, hover/focus feedback, pressed state, selected state and glow remain Ink Navy. The title-bar brand/version group also applies the lock locally, so the version badge text, border, tinted fill, hover tint and accent separator remain Ink Navy. Other navigation controls in the rail and the remaining window controls and the rest of the title bar are not locked. The user's global accent selection continues to control the rest of the application, including window controls, the other navigation buttons, toolbars, settings, AI Assistant, library, history, and active document tools. Light/Dark appearance remains global and is intentionally inherited by all locked brand elements.

**Implementation rule:** keep `.mg-brand-locked` local to explicit brand surfaces and identity elements. Do not apply it to `html`, `body`, the `AppShell` root, or the application root. When adding a new accent-dependent visual to one of the brand surfaces, use the existing `--nm-*` / `--mg-*` tokens so it automatically remains Ink Navy.
