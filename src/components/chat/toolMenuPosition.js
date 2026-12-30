"use strict";

/**
 * Keep an absolutely-positioned toolbar menu inside the visible viewport.
 * This is intentionally a small DOM-only helper so it can be unit tested
 * without mounting the full Electron/React application.
 * @param {HTMLElement | null} container
 * @param {number} viewportWidth
 * @param {number} [gutter]
 * @returns {{ left: number, width: number } | null}
 */
function positionToolMenuWithinViewport(container, viewportWidth, gutter = 12) {
  const menu = container && container.querySelector('[role="menu"]');
  const anchor = container && container.getBoundingClientRect();
  const viewport = Number(viewportWidth);
  if (!menu || !anchor || !Number.isFinite(viewport) || viewport <= 0) return null;

  const safeGutter = Math.max(0, Math.min(Number(gutter) || 0, viewport / 2));
  const maxWidth = Math.max(1, viewport - safeGutter * 2);
  const measuredWidth = Number(menu.offsetWidth) || maxWidth;
  const width = Math.min(Math.max(1, measuredWidth), maxWidth);
  const maxLeft = Math.max(safeGutter, viewport - width - safeGutter);
  const anchorLeft = Number(anchor.left) || 0;
  const left = Math.min(Math.max(safeGutter, anchorLeft), maxLeft);
  const offset = left - anchorLeft;

  menu.style.width = `${width}px`;
  menu.style.left = `${offset}px`;
  return { left, width };
}

module.exports = { positionToolMenuWithinViewport };
