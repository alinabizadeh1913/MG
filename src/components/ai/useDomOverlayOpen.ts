"use client";
import { useEffect, useState } from "react";

/** HTML that must not be covered by an embedded (native) browser view. */
export const OVERLAY_SELECTOR = [
  "[data-modal-portal] > .inset-0", // application dialogs (not toasts)
  '[data-modal-portal] [role="dialog"]',
  "[data-native-overlay]", // context menus
  "[data-ai-modal-layer]", // shared AI Assistant modal layer
  // Status toasts intentionally NOT listed: BrowserView must stay visible so the
  // open AI website remains on screen; the toast sits in a reserved bottom strip.
  'aside.mg-ai [role="dialog"]', // panel-contained AI dialogs
].join(",");

/**
 * True while such an element exists. Body/portals use shallow observation;
 * the AI panel uses subtree observation so nested toasts/modals are seen.
 */
export function useDomOverlayOpen(enabled: boolean): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled) { setOpen(false); return; }
    const watched = new WeakSet<Node>();
    const check = () => {
      document.querySelectorAll("[data-modal-portal]").forEach((node) => watch(node, false));
      setOpen(!!document.querySelector(OVERLAY_SELECTOR));
    };
    const observer = new MutationObserver(check);
    const watch = (node: Node | null, subtree: boolean) => {
      if (!node || watched.has(node)) return;
      watched.add(node);
      observer.observe(node, { childList: true, subtree });
    };
    const watchHosts = () => {
      watch(document.body, false);
      watch(document.fullscreenElement, false);
      watch(document.querySelector("aside.mg-ai"), true);
      check();
    };
    watchHosts();
    document.addEventListener("fullscreenchange", watchHosts);
    return () => { observer.disconnect(); document.removeEventListener("fullscreenchange", watchHosts); };
  }, [enabled]);
  return open;
}
