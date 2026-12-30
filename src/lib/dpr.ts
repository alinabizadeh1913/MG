"use client";

import { useEffect, useState } from "react";

/**
 * Notifies when window.devicePixelRatio changes (moving the window between a
 * laptop panel and an external monitor, changing Windows scaling, browser zoom).
 * matchMedia("(resolution: Xdppx)") only fires once per value, so it is re-armed.
 */
export function subscribeDpr(cb: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  let mq: MediaQueryList | null = null;
  let stopped = false;

  const arm = () => {
    if (stopped) return;
    mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener("change", onChange, { once: true });
  };
  const onChange = () => {
    cb();
    arm();
  };
  arm();
  return () => {
    stopped = true;
    mq?.removeEventListener("change", onChange);
  };
}

/** Increments every time the pixel ratio changes. */
export function useDprTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeDpr(() => setTick((t) => t + 1)), []);
  return tick;
}

/**
 * Pixel ratio used for the BACKING STORES of the ink canvases.
 * A 34" ultrawide at 125-150 % scaling (or a 4K panel at 250 %) would otherwise
 * allocate two 3000x1500+ canvases per layer at 1.5-2.5x; beyond 2x the extra
 * pixels are invisible for ink but cost GPU memory and fill-rate on every
 * clear/blit. The PDF page bitmap is already capped at 2 the same way.
 */
export const MAX_INK_DPR = 2;
export function inkDpr(): number {
  if (typeof window === "undefined") return 1;
  return Math.min(window.devicePixelRatio || 1, MAX_INK_DPR);
}
