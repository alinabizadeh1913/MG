import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";

pdfjsLib.GlobalWorkerOptions.workerSrc = "pdf.worker.min.mjs";

/**
 * Documents currently owned by mounted PDF viewers. AI features reuse these
 * documents so the active reader does not need to parse the same PDF twice.
 */
const docs = new Map<string, PDFDocumentProxy>();

/**
 * A PDF can remain open in a tab while its viewer is not mounted (for example,
 * when the user references a background tab from Chat). In that case AI gets a
 * short-lived lease backed by the already-saved library file. Concurrent AI
 * requests for the same path share one loading task.
 */
export interface PdfDocLease {
  doc: PDFDocumentProxy;
  release: () => void;
}

type ManagedPdf = {
  doc: PDFDocumentProxy;
  task: ReturnType<typeof pdfjsLib.getDocument>;
  refs: number;
};
const managedDocs = new Map<string, ManagedPdf>();
const pendingManagedDocs = new Map<string, Promise<ManagedPdf>>();

export function registerPdfDoc(filePath: string, doc: PDFDocumentProxy) {
  if (filePath) docs.set(filePath, doc);
}

export function unregisterPdfDoc(filePath: string, doc: PDFDocumentProxy) {
  if (docs.get(filePath) === doc) docs.delete(filePath);
}

export function getPdfDoc(filePath: string): PDFDocumentProxy | undefined {
  return docs.get(filePath);
}

export async function acquirePdfDoc(filePath: string): Promise<PdfDocLease> {
  if (!filePath) throw new Error("Choose an open PDF document first.");

  const viewerDoc = docs.get(filePath);
  if (viewerDoc) return { doc: viewerDoc, release: () => undefined };

  const bridge = typeof window !== "undefined" ? window.electronAPI : undefined;
  if (!bridge?.loadLibraryFile) {
    throw new Error("This PDF is not currently loaded in the reader. Open it again and retry.");
  }

  let entry = managedDocs.get(filePath);
  if (!entry) {
    let pending = pendingManagedDocs.get(filePath);
    if (!pending) {
      pending = (async () => {
        const bytes = await bridge.loadLibraryFile(filePath);
        if (!bytes || bytes.length === 0) {
          throw new Error("Could not read the selected PDF from the document library. Reopen the PDF and retry.");
        }
        const task = pdfjsLib.getDocument({ data: new Uint8Array(bytes) });
        try {
          const doc = await task.promise;
          return { doc, task, refs: 0 };
        } catch (error) {
          try { await task.destroy(); } catch { /* ignore cleanup errors */ }
          throw error;
        }
      })();
      pendingManagedDocs.set(filePath, pending);
    }
    try {
      entry = await pending;
      if (!managedDocs.has(filePath)) managedDocs.set(filePath, entry);
    } finally {
      if (pendingManagedDocs.get(filePath) === pending) pendingManagedDocs.delete(filePath);
    }
  }

  entry.refs += 1;
  let released = false;
  return {
    doc: entry.doc,
    release: () => {
      if (released) return;
      released = true;
      entry!.refs = Math.max(0, entry!.refs - 1);
      if (entry!.refs === 0 && managedDocs.get(filePath) === entry) {
        managedDocs.delete(filePath);
        void entry!.task.destroy().catch(() => undefined);
      }
    },
  };
}
