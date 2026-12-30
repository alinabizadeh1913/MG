"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  ReactNode,
} from "react";

/**
 * Where the drawing toolbar (pen / eraser / colours …) is shown.
 *  - header : in the top app bar (original place)
 *  - bottom : inside the page, floating at the bottom centre
 *  - free   : inside the page, a floating bar you can drag anywhere
 */
export type ToolbarPlacement = "header" | "bottom" | "free";

/** Position of the free toolbar as a fraction (0..1) of the free range of the page. */
export interface FreePos {
  fx: number;
  fy: number;
}

/** Top-centre with a small fixed gap from the top edge. */
export const DEFAULT_FREE_POS: FreePos = { fx: 0.5, fy: 0.04 };

const PLACEMENT_KEY = "margyn_toolbar_placement";
const FREE_POS_KEY = "margyn_toolbar_free_pos";
const PLACEMENTS: ToolbarPlacement[] = ["header", "bottom", "free"];

interface ToolbarLayoutContextType {
  placement: ToolbarPlacement;
  setPlacement: (p: ToolbarPlacement) => void;
  freePos: FreePos;
  setFreePos: (p: FreePos) => void;
  /** Reset free position to top-centre (used when (re)entering free mode). */
  resetFreePos: () => void;
}

const ToolbarLayoutContext = createContext<ToolbarLayoutContextType | undefined>(
  undefined,
);

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export function ToolbarLayoutProvider({ children }: { children: ReactNode }) {
  const [placement, setPlacementState] = useState<ToolbarPlacement>("header");
  const [freePos, setFreePosState] = useState<FreePos>(DEFAULT_FREE_POS);
  const placementRef = useRef<ToolbarPlacement>("header");
  const beforeFullscreenRef = useRef<ToolbarPlacement | null>(null);

  useEffect(() => {
    placementRef.current = placement;
  }, [placement]);

  useEffect(() => {
    try {
      const p = localStorage.getItem(PLACEMENT_KEY) as string | null;
      if (p && PLACEMENTS.includes(p as ToolbarPlacement)) {
        setPlacementState(p as ToolbarPlacement);
        placementRef.current = p as ToolbarPlacement;
      } else if (p === "side") {
        setPlacementState("header");
        placementRef.current = "header";
        localStorage.setItem(PLACEMENT_KEY, "header");
      }
      // Free position is intentionally NOT restored from disk: every time the
      // user enters free mode the bar starts top-centre again.
    } catch {}
  }, []);

  const writeFreePos = useCallback((next: FreePos) => {
    const clamped = { fx: clamp01(next.fx), fy: clamp01(next.fy) };
    setFreePosState(clamped);
    try {
      localStorage.setItem(FREE_POS_KEY, JSON.stringify(clamped));
    } catch {}
  }, []);

  const resetFreePos = useCallback(() => {
    writeFreePos(DEFAULT_FREE_POS);
  }, [writeFreePos]);

  const setPlacement = useCallback(
    (p: ToolbarPlacement) => {
      setPlacementState(p);
      placementRef.current = p;
      // Every time free mode is entered (from header/bottom or re-toggled),
      // snap the floating bar back to top-centre.
      if (p === "free") writeFreePos(DEFAULT_FREE_POS);
      try {
        localStorage.setItem(PLACEMENT_KEY, p);
      } catch {}
    },
    [writeFreePos],
  );

  const setFreePos = useCallback(
    (pos: FreePos) => {
      writeFreePos(pos);
    },
    [writeFreePos],
  );

  // Fullscreen: force free @ top-centre; exit restores the prior placement.
  // Auto switch does not rewrite the saved "user" placement preference.
  useEffect(() => {
    const onFs = () => {
      if (document.fullscreenElement) {
        if (beforeFullscreenRef.current === null) {
          beforeFullscreenRef.current = placementRef.current;
        }
        setPlacementState("free");
        placementRef.current = "free";
        writeFreePos(DEFAULT_FREE_POS);
      } else {
        const restore = beforeFullscreenRef.current ?? "header";
        beforeFullscreenRef.current = null;
        setPlacementState(restore);
        placementRef.current = restore;
        // Keep localStorage preference as the restored non-FS placement.
        try {
          localStorage.setItem(PLACEMENT_KEY, restore);
        } catch {}
      }
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, [writeFreePos]);

  const value = useMemo(
    () => ({ placement, setPlacement, freePos, setFreePos, resetFreePos }),
    [placement, setPlacement, freePos, setFreePos, resetFreePos],
  );

  return (
    <ToolbarLayoutContext.Provider value={value}>
      {children}
    </ToolbarLayoutContext.Provider>
  );
}

export function useToolbarLayout() {
  const ctx = useContext(ToolbarLayoutContext);
  if (!ctx)
    throw new Error("useToolbarLayout must be used within ToolbarLayoutProvider");
  return ctx;
}

/** Handlers the toolbar needs; provided by AppContent so docked toolbars inside the viewers can use them. */
export interface ToolbarActions {
  onClearCurrentPage: () => void;
  onClearAllPages: () => void;
  hasText: boolean;
}

const ToolbarActionsContext = createContext<ToolbarActions | null>(null);
export const ToolbarActionsProvider = ToolbarActionsContext.Provider;
export const useToolbarActions = () => useContext(ToolbarActionsContext);
