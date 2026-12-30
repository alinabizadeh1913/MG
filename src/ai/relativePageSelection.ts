export type RelativePageSelectionResult = { pages: number[]; error?: string };

/**
 * Resolves offsets around the Reader's current PDF page. Offsets are relative
 * to the page visible when generation starts; output is always 1-based PDF page
 * numbers, bounded by the document when its page count is known.
 */
export function resolveRelativePageSelection(
  currentPage: number,
  totalPages: number,
  startOffset: number,
  endOffset: number,
  maxPages = 400,
): RelativePageSelectionResult {
  if (!Number.isSafeInteger(currentPage) || currentPage < 1) {
    return { pages: [], error: "The current Reader page is not available yet. Try again in a moment." };
  }
  if (!Number.isSafeInteger(startOffset) || !Number.isSafeInteger(endOffset) || startOffset < -400 || startOffset > 400 || endOffset < -400 || endOffset > 400) {
    return { pages: [], error: "Relative offsets must be whole numbers between −400 and +400 pages." };
  }
  if (startOffset > endOffset) {
    return { pages: [], error: "The start offset must be less than or equal to the end offset." };
  }
  const knownTotal = Number.isSafeInteger(totalPages) && totalPages > 0 ? totalPages : Number.MAX_SAFE_INTEGER;
  const first = Math.max(1, currentPage + startOffset);
  const last = Math.min(knownTotal, currentPage + endOffset);
  if (last < first) {
    return { pages: [], error: "This relative range does not include any pages in the current document." };
  }
  const count = last - first + 1;
  if (count > maxPages) {
    return { pages: [], error: `Select a smaller range (up to ${maxPages} pages at a time).` };
  }
  return { pages: Array.from({ length: count }, (_, index) => first + index) };
}
