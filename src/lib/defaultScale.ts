/**
 * Adaptive initial zoom for the reader.
 *
 * Large monitors keep the historical defaults (PDF 1.3, blank page 1.0).
 * Compact laptop viewports start slightly zoomed out so a full page fits
 * without the user having to zoom out first. Saved per-file scales always win.
 */

function viewportBucket(): "compact" | "laptop" | "desktop" {
  if (typeof window === "undefined") return "desktop";
  const h = window.innerHeight || 0;
  const w = window.innerWidth || 0;
  // 13–14" laptops and short windows
  if (h > 0 && (h <= 800 || w <= 1280)) return "compact";
  // 15–16" / modest external displays
  if (h > 0 && (h <= 960 || w <= 1440)) return "laptop";
  return "desktop";
}

/** Default PDF zoom (historical baseline 1.3). */
export function adaptivePdfDefaultScale(base = 1.3): number {
  const bucket = viewportBucket();
  if (bucket === "compact") return Math.round(base * 0.72 * 100) / 100; // ~0.94
  if (bucket === "laptop") return Math.round(base * 0.88 * 100) / 100; // ~1.14
  return base;
}

/** Default regular/blank page zoom (historical baseline 1.0). */
export function adaptiveBlankDefaultScale(base = 1): number {
  const bucket = viewportBucket();
  if (bucket === "compact") return Math.round(base * 0.72 * 100) / 100; // ~0.72
  if (bucket === "laptop") return Math.round(base * 0.88 * 100) / 100; // ~0.88
  return base;
}
