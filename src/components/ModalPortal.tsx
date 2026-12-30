"use client";

import React from "react";
import { createPortal } from "react-dom";

const BASE_MODAL_PORTAL_Z = 2_147_483_646;

/**
 * Global overlay portal for application-wide dialogs.
 *
 * - Portals outside AppShell/reader/sidebar stacking contexts, so the title bar,
 *   side rail, toolbars and floating panels can never paint above a dialog.
 * - When the app is in native DOM fullscreen, mounts inside that fullscreen
 *   element because content portaled to document.body would be hidden by the
 *   browser's fullscreen top layer.
 * - Uses a dedicated top-level stacking context and lets the actual overlay
 *   handle pointer input.
 */
export default function ModalPortal({
  children,
  active = true,
  priority = 0,
}: {
  children: React.ReactNode;
  active?: boolean;
  /** Small positive priority for nested confirmations that must sit above a parent modal. */
  priority?: number;
}) {
  if (!active || typeof document === "undefined") return null;

  const host = document.fullscreenElement ?? document.body;
  const zIndex = Math.min(
    2_147_483_647,
    BASE_MODAL_PORTAL_Z + Math.max(0, Math.floor(priority)),
  );

  return createPortal(
    <div className="mg-modal-portal-root" style={{ zIndex }} data-modal-portal="global">
      {children}
    </div>,
    host,
  );
}
