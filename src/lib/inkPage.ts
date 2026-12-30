/** The Infinite Canvas is a single endless sheet; its ink is always stored as page 1. */
export const INFINITE_CANVAS_PAGE = 1;

/** Page number under which the active tab's ink is stored. */
export function inkPageFor(tab: { isInfinite?: boolean } | null | undefined, currentPage: number): number {
  return tab?.isInfinite ? INFINITE_CANVAS_PAGE : currentPage;
}
