# MARGYN theme system

The application theme is composed from two independent attributes on the root `<html>` element:

- `data-mode="dark|light"` chooses the neutral surface system.
- `data-accent` chooses only interaction/highlight colours (Ink Navy, Ruby, Sapphire, …).

The default is **Snow Pearl** (`light`) with the **Ink Navy** accent (`slate`). The dark appearance is a soft graphite canvas. Ink Navy remains the exact same brand colour in both light and dark appearances. Avoid pure `#000` as the application canvas and pure `#fff` as the light canvas.

## Persistence

- Browser/Electron first-paint preferences: `localStorage` keys `margyn.appearance` and `margyn.accent`.
- Durable application settings: core SQLite settings keys `themeMode` and `themeAccent`.
- `src/lib/theme.ts` owns validation, application, storage keys, and `THEME_BOOT_SCRIPT`.
- `src/components/SettingsView.tsx` is the interactive control surface and persists both axes independently.

## Styling contract

- Neutral layers must use `--nm-deep`, `--nm-panel`, `--nm-raise`, `--nm-line`, `--nm-text`, `--nm-muted`, `--nm-dim`, and `--nm-faint` (or their Tailwind `nm-*` utilities). Both dim and faint helper text are calibrated for at least 4.5:1 against their active panel surfaces.
- Accent fills use `--nm-accent`; their foreground is paired through `--nm-accent-ink`.
- Accent text on soft surfaces uses `--nm-accent-text`, with separately calibrated `--nm-accent-text-light` and `--nm-accent-text-dark` values. Theme text colours are tested to a minimum 4.5:1 contrast against neutral and 10% accent-tinted panel surfaces. Common light-mode status utilities are remapped from pale decorative shades to stronger readable text colours.
- Soft fills and outlines use `--nm-accent-soft`, `--nm-accent-wash`, and `--nm-accent-border`; do not select white/dark text based only on the raw accent swatch.
- Ink Navy is a brand constant: `#2B5282` in both modes. It must not be lightened or darkened by the active appearance mode.
- Status colours are separate from the user-selected accent. Solid semantic success/danger controls use darkened, AA-safe fills; low-opacity status tints remain decorative backgrounds only. Light-mode status text maps pale Tailwind shades to deeper readable equivalents, and warning emphasis uses `--nm-warning-strong`.
- Prefer theme tokens over hard-coded white/black values for application chrome. Pure white remains appropriate for a rendered PDF/document page or an intentionally white colour swatch.
