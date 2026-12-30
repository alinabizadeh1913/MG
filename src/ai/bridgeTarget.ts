import { resolveRelativePageSelection } from "./relativePageSelection";

/**
 * Resolve the page scope for an External AI import.
 *
 * The reader's current page is the source of truth. A persisted export session
 * is useful for multi-page imports only when it actually contains that page;
 * otherwise old page selections must not pull imports back to a stale page.
 */
export function resolveBridgeImportTarget(
  currentPage: unknown,
  exportedPages: unknown = [],
): { page: number; pages: number[]; keepExportPageScope: boolean } {
  const numericPage = Number(currentPage);
  // Never guess a destination: a wrong page is worse than a refused import.
  if (!Number.isSafeInteger(numericPage) || numericPage < 1) {
    throw new Error("The current PDF page is not available yet. Wait for the page to load, then import again.");
  }
  const page = numericPage;
  const validExportedPages = Array.isArray(exportedPages)
    ? [...new Set(exportedPages.filter((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0))].sort((a, b) => a - b)
    : [];
  const keepExportPageScope = validExportedPages.includes(page);
  return {
    page,
    pages: keepExportPageScope ? validExportedPages : [page],
    keepExportPageScope,
  };
}

type AudioPageSelection = {
  mode?: string;
  rangeMode?: string;
  relativeStartOffset?: number | null;
  relativeEndOffset?: number | null;
  resolvedPages?: number[];
  error?: string | null;
} | null | undefined;

/**
 * Pages for an audio-lesson export. The Lesson tab snapshot supplies the
 * selection mode; anything relative to "here" is resolved against the page on
 * screen now, never against the page stored in the snapshot.
 */
export function resolveAudioExportPages(selection: AudioPageSelection, livePage: number, totalPages: number): number[] {
  if (selection?.mode === "text") throw new Error("Audio lessons require PDF pages. In the Lesson tab, choose This page or Pages… and select one or more PDF pages.");
  let pages = [livePage];
  if (selection?.mode === "range") {
    if (selection.rangeMode === "relative") {
      const resolved = resolveRelativePageSelection(livePage, totalPages, Number(selection.relativeStartOffset) || 0, Number(selection.relativeEndOffset) || 0);
      if (resolved.error) throw new Error(`The Lesson page selection is invalid: ${resolved.error}`);
      pages = resolved.pages;
    } else {
      if (selection.error) throw new Error(`The Lesson page selection is invalid: ${selection.error}`);
      pages = selection.resolvedPages || [];
      if (!pages.length) throw new Error("The Lesson tab has no valid resolved page selection. Open the Lesson tab, review Pages…, then export again.");
    }
  }
  return [...new Set(pages)].filter((page) => Number.isSafeInteger(page)).sort((a, b) => a - b);
}
