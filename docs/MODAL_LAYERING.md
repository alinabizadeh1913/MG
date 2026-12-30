# MARGYN Global Modal Layering

MARGYN uses one shared modal portal for application-wide dialogs. A dialog that is expected to cover the whole application must render through `src/components/ModalPortal.tsx` rather than relying on a large `z-index` inside a page component.

## Why the shared portal exists

The desktop shell contains independent stacking contexts for the title bar, reader, side rail, toolbar, AI assistant and other floating UI. A descendant cannot escape its ancestor's stacking context, no matter how large its local `z-index` becomes. Full-screen dialogs rendered inside a page can therefore appear below the title bar or side rail.

`ModalPortal` moves application-wide dialogs out of those local trees and gives them a dedicated top-level stacking context (`z-index: 2147483646`). The dialog backdrop and panel remain responsible for their own layout, focus and pointer handling.

## Fullscreen support

The portal host is selected at render time:

- Normal window: `document.body`.
- Native DOM fullscreen: `document.fullscreenElement`.

This is important because browsers only paint descendants of the active fullscreen element while fullscreen is active. A portal mounted to `document.body` would otherwise disappear behind the fullscreen top layer.

## Usage

```tsx
import ModalPortal from "@/components/ModalPortal";

{isOpen && (
  <ModalPortal>
    <div className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 p-4">
      <section role="dialog" aria-modal="true">
        {/* dialog content */}
      </section>
    </div>
  </ModalPortal>
)}
```

For a group of mutually exclusive dialogs, `active` can keep the portal unmounted when none are open. A small `priority` can be supplied when a nested confirmation must be above its parent dialog.

```tsx
<ModalPortal active={isDialogOpen}>
  {isDialogOpen ? <Dialog /> : null}
</ModalPortal>
```

## Scope

Use the global portal for application-level confirmations, settings dialogs, page notes, PDF navigation/leave confirmations, AI workspace dialogs, library deletion confirmations and history dialogs.

Menus, select popovers, tooltips and context menus are not dialogs; they retain their own positioning portals and are naturally covered by the global modal plane. A panel-contained prompt should only remain local when that confinement is an explicit product requirement.

Native browser/Electron `alert`, `confirm` and file-picker dialogs are outside the DOM stacking model and do not use this portal.
