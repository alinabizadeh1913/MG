# MARGYN AI Workspace — UI/UX Audit

## Adaptive control rules

The composer uses the same capability registry as the Electron request engine. Unknown model IDs are not assumed to support provider-native Search or configurable Thinking.

- Search is rendered only when the model exposes a recognised native route or the encrypted Tavily credential is configured.
- The Native route is listed only for a recognised model/API combination. If the route is supported but the user has not acknowledged possible provider-side usage, the option is visibly permission-gated; unsupported routes are omitted.
- External · Tavily is rendered only when a Tavily key is configured.
- Auto is rendered only when at least one route can actually run. It prefers acknowledged native Search and falls back to External only for a pre-output compatibility error.
- Think is rendered only for model/provider combinations with an adapter-supported reasoning control. Intrinsic-reasoning models show a passive Reasoning indicator; unsupported models show neither.
- Image attachment is available only when the selected model is positively identified as vision-capable. Text/reference/ZIP attachments remain separate.

## Interaction and accessibility

- Search and Thinking menus use `menu` / `menuitemradio` semantics and `aria-expanded` / `aria-controls` on triggers.
- Arrow Up/Down, Home and End move among enabled choices. Escape closes the menu and restores focus to its trigger.
- Selecting a route or effort returns focus to the relevant trigger.
- Menus are clamped to the viewport and repositioned on resize, preventing horizontal overflow when the Search/Think controls wrap onto another toolbar row on narrow screens.
- Menus close on outside pointer input and when the selected provider/model changes.
- Preferences are persisted; the selected route and reasoning effort are retained for regeneration.

## Visual check

A Chromium component-level harness was used with the project's actual `globals.css` theme tokens and a markup/interaction fixture matching the composer controls. It was checked in Light and Dark at 360×800, 390×844, 768×900 and 1365×900.

Verified in the harness:

- no horizontal page overflow at the four viewport sizes;
- Search menu stays inside the viewport when its trigger is in the wrapped mobile toolbar;
- Search and Thinking menus support Home/End and Escape focus restoration;
- when a model has no Search or Thinking capability, those controls are hidden;
- intrinsically reasoning models show only the passive Reasoning indicator.

This component-level browser check is not a substitute for an end-to-end run of the full Electron application. Perform a final visual smoke test in Electron after the runtime binary has been installed locally.
