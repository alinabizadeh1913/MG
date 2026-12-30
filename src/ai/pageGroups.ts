import type { AiKind } from "./types";

/** Stable group identity for all Lesson/Quiz generations tied to one owning slider page. */
export function pageResultGroupId(kind: AiKind, filePath: string | null, pages: number[]): string | null {
  if (!filePath || !pages.length) return null;
  const normalizedPages = [...new Set(pages.map((page) => Math.max(1, Math.floor(page))))].sort((a, b) => a - b);
  const input = `${kind}\u0000${filePath}\u0000${normalizedPages.join(",")}`;
  // 32-bit FNV-1a: deterministic across app runs and supported by the
  // project's ES2017 renderer target. The full page identity stays in metadata.
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash = Math.imul(hash ^ input.charCodeAt(i), 0x01000193) >>> 0;
  }
  return `page_${kind}_${hash.toString(36)}`;
}

export function resultAnchorPage(meta: unknown, pages: number[], fallbackPage = 1): number {
  const anchor = Number((meta as { anchorPage?: unknown } | null)?.anchorPage);
  if (Number.isSafeInteger(anchor) && anchor > 0) return anchor;
  return pages.find((page) => Number.isSafeInteger(page) && page > 0) ?? fallbackPage;
}
