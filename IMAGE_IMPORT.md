# Image import, paste & drag-and-drop

External images enter MARGYN only via **Ctrl/Cmd+V** (system clipboard) or **drag & drop** (desktop / other apps).

- Works on every ink surface (PDF/Slider page layer, slide margin, Regular Page, Infinite Canvas) because it is built into `useInkCanvas`.
- Original file bytes are stored as the stroke's data URL (no re-encode); drawn with high-quality smoothing. Placed at 1:1 physical pixels (÷ devicePixelRatio), shrunk uniformly only if larger than 90% of the surface.
- Images are normal `image` strokes: select, move, resize (corner handles keep aspect; edges stretch; Shift locks edges), copy/cut/paste, duplicate, delete, undo/redo, save, PDF export. Text tool annotations can be placed on top.
- Paste target: canvas under the pointer, else last-used, else largest visible. Drop target: canvas under the drop point. Repeated imports at one spot cascade by 16px.
- Ctrl+V now defers to the native `paste` event: a system image wins, otherwise the in-app ink clipboard pastes as before (150 ms key fallback if no paste event fires).

Changed: `src/components/reader/useInkCanvas.ts`, `src/components/reader/inkRender.ts`.
