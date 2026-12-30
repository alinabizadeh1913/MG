"use client";

import { useDprTick } from "@/lib/dpr";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import ModalPortal from "../ModalPortal";
import * as pdfjsLib from "pdfjs-dist";
import { useSession } from "@/providers/SessionProvider";
import { useTool } from "@/providers/ToolProvider";
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize,
  Minimize,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  Palette,
  ShieldAlert,
  Lock,
  Hash,
  Type,
  Images,
} from "lucide-react";
import Typography from "@/typography";
import PdfDrawingLayer from "./PdfDrawingLayer";
import { ToolbarDock } from "./ToolbarDock";
import { SideRail } from "./SideRail";
import { EmptyWorkspace } from "../main/EmptyWorkspace";

import { buildTextLines } from "./pdfText";
import type { TextLine } from "./inkTypes";
import ColorPicker from "./ColorPicker";
import { usePaneFocused } from "./PaneContext";
import { registerPdfDoc, unregisterPdfDoc } from "@/ai/pdfRegistry";
import { adaptivePdfDefaultScale } from "@/lib/defaultScale";
import { getSetting, setSetting } from "@/db";
import { STUDY_VISIBILITY_ENABLED_KEY } from "@/lib/studyVisibilityGuard";

pdfjsLib.GlobalWorkerOptions.workerSrc = "pdf.worker.min.mjs";

const REQUIRED_PHRASE = "I AM BREAKING MY FOCUS";
const DEFAULT_SCALE = adaptivePdfDefaultScale(1.3);
const PREFETCH_WINDOW = 2; // PERF: was 5 (up to 10 hi-DPI canvases in RAM)
const MAX_CACHE_SIZE = 7; // PERF: was 20 pages of full-DPI bitmaps (hundreds of MB)

interface LoadedDoc {
  id: number;
  doc: pdfjsLib.PDFDocumentProxy;
}
interface DisplayedPage {
  key: string;
  pageNumber: number;
  width: number;
  height: number;
}
interface CachedPage {
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
  textLines: TextLine[];
}
interface StudyThumbnail { pageNumber: number; src: string }

interface PdfViewerProps {
  fileData: Uint8Array | null;
  filePath?: string;
  tabId?: string;
  initialScale?: number;
  canvasBg: string;
  onCanvasBgChange: (color: string) => void;
  onDocumentLoad?: (totalPages: number) => void;
  onDropPdf?: (file: File) => void;
  onOpenPdf?: () => void;
  onOpenNewDocument?: () => void;
  onScaleChange?: (scale: number) => void;
  onTextLayerStatus?: (hasText: boolean) => void;
  onOpenNote?: () => void;
  hasPageNote?: boolean;
  isCompleted?: boolean;
}

export default function PdfViewer({
  fileData,
  filePath,
  tabId,
  initialScale,
  canvasBg,
  onCanvasBgChange,
  onDocumentLoad,
  onDropPdf,
  onOpenPdf,
  onOpenNewDocument,
  onScaleChange,
  onTextLayerStatus,
  onOpenNote,
  hasPageNote = false,
  isCompleted,
}: PdfViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const goToPageInputRef = useRef<HTMLInputElement>(null);

  const docIdRef = useRef(0);
  const inflightRef = useRef<Promise<void>>(Promise.resolve());
  const displayedKeyRef = useRef<string | null>(null);

  const cacheRef = useRef<Map<string, CachedPage>>(new Map());
  const prefetchingRef = useRef<Set<string>>(new Set());

  const holdTimeout = useRef<NodeJS.Timeout | null>(null);
  const holdInterval = useRef<NodeJS.Timeout | null>(null);

  const { isActive, lastFocusPage, currentPage, setCurrentPage } = useSession();
  const { tool } = useTool();
  const paneFocused = usePaneFocused();

  const [loadedDoc, setLoadedDoc] = useState<LoadedDoc | null>(null);
  const [scale, setScale] = useState(initialScale || DEFAULT_SCALE);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [displayed, setDisplayed] = useState<DisplayedPage | null>(null);
  const [textLines, setTextLines] = useState<TextLine[]>([]);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [studyVisibilityEnabled, setStudyVisibilityEnabled] = useState(false);
  const [studyStripMinimized, setStudyStripMinimized] = useState(false);
  const [studyStripStateLoadedKey, setStudyStripStateLoadedKey] = useState<string | null>(null);
  const [studyThumbnails, setStudyThumbnails] = useState<StudyThumbnail[]>([]);
  const [studyScrubPage, setStudyScrubPage] = useState(currentPage);
  const studyThumbnailCacheRef = useRef<Map<string, string>>(new Map());

  // The preference is scoped to a specific tab, PDF and page. This means
  // changing tabs or pages restores that exact location's last expanded / 
  // minimized state instead of leaking one page's choice into another.
  const pdfFingerprint = (loadedDoc?.doc as unknown as { fingerprints?: string[] | null } | null)?.fingerprints?.[0] || "";
  const studyStripDocumentIdentity = filePath?.trim() || pdfFingerprint || (loadedDoc ? `memory:${loadedDoc.id}` : "unsaved-document");
  const studyStripTabIdentity = tabId?.trim() || studyStripDocumentIdentity;
  const studyStripStateKey = `studyVisibility.stripState.v2:${encodeURIComponent(studyStripTabIdentity)}:${encodeURIComponent(studyStripDocumentIdentity)}:${currentPage}`;

  useEffect(() => {
    let live = true;
    setStudyStripStateLoadedKey(null);
    getSetting(studyStripStateKey).then((value) => {
      if (!live) return;
      setStudyStripMinimized(value === "minimized" || value === "true");
      setStudyStripStateLoadedKey(studyStripStateKey);
    }).catch((error) => {
      if (!live) return;
      console.warn("Could not restore the Page Visibility layout preference:", error);
      setStudyStripMinimized(false);
      setStudyStripStateLoadedKey(studyStripStateKey);
    });
    return () => { live = false; };
  }, [studyStripStateKey]);

  const setStudyStripMinimizedPersisted = useCallback((minimized: boolean) => {
    const key = studyStripStateKey;
    setStudyStripMinimized(minimized);
    setStudyStripStateLoadedKey(key);
    void setSetting(key, minimized ? "minimized" : "expanded").catch((error) => {
      console.warn("Could not save the Page Visibility layout preference:", error);
    });
  }, [studyStripStateKey]);

  useEffect(() => {
    let live = true;
    getSetting(STUDY_VISIBILITY_ENABLED_KEY).then((value) => {
      if (live) setStudyVisibilityEnabled(value === "true");
    }).catch(() => { if (live) setStudyVisibilityEnabled(false); });
    const onVisibilityChange = (event: Event) => {
      const enabled = (event as CustomEvent<{ enabled?: boolean }>).detail?.enabled === true;
      setStudyVisibilityEnabled(enabled);
      if (!enabled) setStudyThumbnails([]);
    };
    window.addEventListener("margyn-study-visibility-change", onVisibilityChange as EventListener);
    return () => {
      live = false;
      window.removeEventListener("margyn-study-visibility-change", onVisibilityChange as EventListener);
    };
  }, []);

  const [showLoadingSpinner, setShowLoadingSpinner] = useState(false);

  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });

  const [showBackModal, setShowBackModal] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [confirmError, setConfirmError] = useState(false);
  const [pendingBackPage, setPendingBackPage] = useState<number | null>(null);
  const pendingBackResolveRef = useRef<((ok: boolean) => void) | null>(null);
  useEffect(() => () => {
    pendingBackResolveRef.current?.(false);
    pendingBackResolveRef.current = null;
  }, []);

  const [showGoToPageModal, setShowGoToPageModal] = useState(false);
  const [goToPageValue, setGoToPageValue] = useState("");

  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (initialScale) setScale(initialScale);
  }, [initialScale]);

  const changeScale = useCallback(
    (newScale: number) => {
      setScale(newScale);
      if (onScaleChange) onScaleChange(newScale);
    },
    [onScaleChange],
  );

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showBackModal) { setShowBackModal(false); setPendingBackPage(null); pendingBackResolveRef.current?.(false); pendingBackResolveRef.current = null; }
        else if (showGoToPageModal) setShowGoToPageModal(false);
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [showBackModal, showGoToPageModal]);


  const isNavigationLocked =
    !isActive && lastFocusPage !== null && !isCompleted;

  // Open a saved AI result at its owning page. Backward jumps during a focus
  // session (or while its post-session page lock is active) use the existing
  // phrase-confirmation modal instead of bypassing the reader's focus rules.
  useEffect(() => {
    const handleAiPageNavigation = (event: Event) => {
      const detail = (event as CustomEvent<{
        filePath?: string | null;
        page?: number;
        handled?: boolean;
        resolve?: (ok: boolean) => void;
      }>).detail;
      if (!detail || !paneFocused || !filePath || !loadedDoc || (detail.filePath && detail.filePath !== filePath)) return;
      detail.handled = true;
      let target = Math.max(1, Math.floor(Number(detail.page) || 1));
      if (loadedDoc) target = Math.min(target, loadedDoc.doc.numPages);
      if (target < currentPage && (isActive || isNavigationLocked)) {
        pendingBackResolveRef.current?.(false);
        pendingBackResolveRef.current = detail.resolve ?? null;
        setPendingBackPage(target);
        setConfirmText("");
        setConfirmError(false);
        setShowBackModal(true);
        setTimeout(() => inputRef.current?.focus(), 150);
      } else {
        setPendingBackPage(null);
        setCurrentPage(target);
        detail.resolve?.(true);
      }
    };
    window.addEventListener("margyn-ai-navigate-page", handleAiPageNavigation);
    return () => window.removeEventListener("margyn-ai-navigate-page", handleAiPageNavigation);
  }, [filePath, paneFocused, currentPage, isActive, isNavigationLocked, loadedDoc, setCurrentPage]);


  const dprTick = useDprTick();
  const requestKey = loadedDoc
    ? `${loadedDoc.id}:${currentPage}:${scale}@${dprTick}`
    : null;
  const isCacheHit = requestKey ? cacheRef.current.has(requestKey) : false;
  const isLoading =
    !isCacheHit &&
    (isRendering ||
      requestKey === null ||
      displayed?.key !== requestKey ||
      revealedKey !== requestKey);

  useEffect(() => {
    if (isLoading) {
      const timer = setTimeout(() => {
        setShowLoadingSpinner(true);
      }, 200);
      return () => clearTimeout(timer);
    } else {
      setShowLoadingSpinner(false);
    }
  }, [isLoading]);

  const latestRef = useRef({
    onDocumentLoad,
    currentPage,
    setCurrentPage,
    onTextLayerStatus,
  });
  useEffect(() => {
    latestRef.current = {
      onDocumentLoad,
      currentPage,
      setCurrentPage,
      onTextLayerStatus,
    };
  });

  const toggleFullscreen = () => {
    if (!document.fullscreenElement)
      viewerRef.current?.requestFullscreen().catch((err) => console.error(err));
    else document.exitFullscreen();
  };

  useEffect(() => {
    const handleFullscreenChange = () =>
      setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      setContainerSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height },
      );
    });
    resizeObserver.observe(container);
    return () => resizeObserver.disconnect();
  }, [fileData]);

  useEffect(() => {
    studyThumbnailCacheRef.current.clear();
    setStudyThumbnails([]);
  }, [fileData]);

  useEffect(() => {
    cacheRef.current.forEach((cached) => {
      cached.canvas.width = 0;
      cached.canvas.height = 0;
    });
    cacheRef.current.clear();
    prefetchingRef.current.clear();
  }, [fileData, scale, dprTick]);

  useEffect(() => {
    setLoadedDoc(null);
    setDisplayed(null);
    setRevealedKey(null);
    setErrorKey(null);
    displayedKeyRef.current = null;
    if (!fileData) {
      latestRef.current.onDocumentLoad?.(0);
      return;
    }

    let cancelled = false;
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(fileData),
    });

    loadingTask.promise
      .then((doc) => {
        if (cancelled) return;
        docIdRef.current += 1;
        setLoadedDoc({ id: docIdRef.current, doc });
        latestRef.current.onDocumentLoad?.(doc.numPages);
        if (latestRef.current.currentPage > doc.numPages)
          latestRef.current.setCurrentPage(1);
      })
      .catch((error) => {
        if (!cancelled) console.error("Failed to load PDF:", error);
      });

    return () => {
      cancelled = true;
      loadingTask.destroy();
    };
  }, [fileData]);

  // Register the committed document against the current tab path separately
  // from the loading effect. A tab can change paths without replacing its byte
  // buffer; keeping these effects separate prevents the AI registry from
  // retaining the previous path (the source of the false "still loading" state).
  useEffect(() => {
    if (!filePath || !loadedDoc) return;
    registerPdfDoc(filePath, loadedDoc.doc);
    window.dispatchEvent(new CustomEvent("margyn-pdf-viewer-ready", { detail: { filePath } }));
    return () => unregisterPdfDoc(filePath, loadedDoc.doc);
  }, [filePath, loadedDoc]);

  useEffect(() => {
    setStudyScrubPage(currentPage);
  }, [currentPage]);

  // The optional study-visibility feature renders only five low-resolution
  // previews. It never keeps thumbnail canvases or full-resolution bitmaps in
  // memory; only small JPEG data URLs are cached, with a strict nine-item cap.
  useEffect(() => {
    if (!studyVisibilityEnabled || !loadedDoc || !paneFocused) {
      setStudyThumbnails([]);
      return;
    }
    let cancelled = false;
    let activeRenderTask: pdfjsLib.RenderTask | null = null;
    const pageNumbers = Array.from({ length: 5 }, (_, index) => currentPage + index - 2)
      .filter((page) => page >= 1 && page <= loadedDoc.doc.numPages);
    const cache = studyThumbnailCacheRef.current;
    const keyFor = (page: number) => `${loadedDoc.id}:${page}`;
    const publishCached = () => setStudyThumbnails(pageNumbers
      .map((pageNumber) => ({ pageNumber, src: cache.get(keyFor(pageNumber)) || "" }))
      .filter((item) => !!item.src));
    publishCached();

    const renderMissing = async () => {
      for (const pageNumber of pageNumbers) {
        if (cancelled) return;
        if (cache.has(keyFor(pageNumber))) continue;
        let canvas: HTMLCanvasElement | null = null;
        try {
          const page = await loadedDoc.doc.getPage(pageNumber);
          if (cancelled) return;
          const base = page.getViewport({ scale: 1 });
          const scaleForThumb = Math.min(0.19, 84 / base.width, 92 / base.height);
          const viewport = page.getViewport({ scale: Math.max(0.06, scaleForThumb) });
          canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.ceil(viewport.width));
          canvas.height = Math.max(1, Math.ceil(viewport.height));
          const context = canvas.getContext("2d", { alpha: false });
          if (!context) continue;
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          activeRenderTask = page.render({ canvasContext: context, viewport });
          await activeRenderTask.promise;
          activeRenderTask = null;
          if (cancelled) return;
          const src = canvas.toDataURL("image/jpeg", 0.72);
          cache.set(keyFor(pageNumber), src);
          while (cache.size > 9) {
            const first = cache.keys().next().value;
            if (!first) break;
            cache.delete(first);
          }
          publishCached();
        } catch (error) {
          if (!cancelled && (error as { name?: string })?.name !== "RenderingCancelledException") {
            console.warn("Could not render a study thumbnail:", error);
          }
        } finally {
          if (canvas) { canvas.width = 0; canvas.height = 0; }
        }
      }
    };
    void renderMissing();
    return () => {
      cancelled = true;
      try { activeRenderTask?.cancel(); } catch {}
    };
  }, [studyVisibilityEnabled, loadedDoc, currentPage, paneFocused]);

  const navigateFromStudyStrip = useCallback((targetPage: number) => {
    if (!paneFocused || !loadedDoc) return;
    const target = Math.max(1, Math.min(loadedDoc.doc.numPages, Math.floor(targetPage)));
    if (target === currentPage) return;
    if (target < currentPage && (isActive || isNavigationLocked)) {
      pendingBackResolveRef.current?.(false);
      pendingBackResolveRef.current = null;
      setPendingBackPage(target);
      setShowBackModal(true);
      setConfirmText("");
      setConfirmError(false);
      window.setTimeout(() => inputRef.current?.focus(), 150);
      return;
    }
    setCurrentPage(target);
  }, [paneFocused, loadedDoc, currentPage, isActive, isNavigationLocked, setCurrentPage]);

  const prefetchPages = useCallback(
    (doc: LoadedDoc, current: number) => {
      const start = Math.max(1, current - PREFETCH_WINDOW);
      const end = Math.min(doc.doc.numPages, current + PREFETCH_WINDOW);

      for (let i = start; i <= end; i++) {
        if (i === current) continue;
        const key = `${doc.id}:${i}:${scale}@${dprTick}`;
        if (cacheRef.current.has(key) || prefetchingRef.current.has(key))
          continue;

        prefetchingRef.current.add(key);
        const delay = Math.abs(i - current) * 50;

        setTimeout(async () => {
          try {
            const page = await doc.doc.getPage(i);
            const viewport = page.getViewport({ scale });
            const outputScale = Math.min(window.devicePixelRatio || 1, 2);

            const offscreen = document.createElement("canvas");
            offscreen.width = Math.floor(viewport.width * outputScale);
            offscreen.height = Math.floor(viewport.height * outputScale);
            const ctx = offscreen.getContext("2d", { alpha: false });
            if (!ctx) return;

            const task = page.render({
              canvasContext: ctx,
              viewport,
              transform:
                outputScale !== 1
                  ? [outputScale, 0, 0, outputScale, 0, 0]
                  : undefined,
            });

            await task.promise;

            const textContent = await page.getTextContent();
            const lines = buildTextLines(
              textContent.items as any[],
              viewport,
              pdfjsLib.Util,
            );

            cacheRef.current.set(key, {
              canvas: offscreen,
              cssWidth: Math.floor(viewport.width),
              cssHeight: Math.floor(viewport.height),
              textLines: lines,
            });

            if (cacheRef.current.size > MAX_CACHE_SIZE) {
              const protectedKey = `${doc.id}:${current}:${scale}@${dprTick}`;
              const oldestKey = cacheRef.current.keys().next().value;
              if (oldestKey && oldestKey !== protectedKey) {
                const c = cacheRef.current.get(oldestKey)?.canvas;
                if (c) {
                  c.width = 0;
                  c.height = 0;
                }
                cacheRef.current.delete(oldestKey);
              }
            }
          } catch (err: any) {
            if (err.message !== "Transport destroyed")
              console.warn(`Prefetch failed for page ${i}`, err);
          } finally {
            prefetchingRef.current.delete(key);
          }
        }, delay);
      }
    },
    [scale, dprTick],
  );

  useLayoutEffect(() => {
    if (!loadedDoc || !requestKey) return;
    if (displayedKeyRef.current === requestKey) return;

    const { doc } = loadedDoc;
    const pageNumber = currentPage;
    const currentKey = requestKey;
    let cancelled = false;
    let task: pdfjsLib.RenderTask | null = null;
    let renderTimeout: NodeJS.Timeout | null = null;
    let getPageTimeout: NodeJS.Timeout | null = null;

    const cached = cacheRef.current.get(currentKey);
    if (cached) {
      const visible = canvasRef.current;
      const visibleCtx = visible?.getContext("2d", { alpha: false });
      if (visible && visibleCtx) {
        visible.width = cached.canvas.width;
        visible.height = cached.canvas.height;
        visibleCtx.drawImage(cached.canvas, 0, 0);
        displayedKeyRef.current = currentKey;
        setDisplayed({
          key: currentKey,
          pageNumber,
          width: cached.cssWidth,
          height: cached.cssHeight,
        });
        setTextLines(cached.textLines);
        latestRef.current.onTextLayerStatus?.(cached.textLines.length > 0);
        setRevealedKey(currentKey);
        setIsRendering(false);
        prefetchPages(loadedDoc, pageNumber);
        return;
      }
    }

    setIsRendering(true);
    const previousRun = inflightRef.current;

    const run = async () => {
      await Promise.race([
        previousRun,
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
      if (cancelled) return;

      let offscreen: HTMLCanvasElement | null = null;
      let page: pdfjsLib.PDFPageProxy | null = null;

      try {
        page = await Promise.race([
          doc.getPage(pageNumber),
          new Promise<never>((_, reject) => {
            getPageTimeout = setTimeout(
              () => reject(new Error("getPage timeout")),
              8000,
            );
          }),
        ]);
        if (getPageTimeout) clearTimeout(getPageTimeout);
        if (cancelled) {
          page.cleanup();
          return;
        }

        const viewport = page.getViewport({ scale });
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);
        const cssWidth = Math.floor(viewport.width);
        const cssHeight = Math.floor(viewport.height);

        offscreen = document.createElement("canvas");
        offscreen.width = Math.floor(viewport.width * outputScale);
        offscreen.height = Math.floor(viewport.height * outputScale);
        const offCtx = offscreen.getContext("2d", { alpha: false });
        if (!offCtx) throw new Error("2D canvas context unavailable");

        task = page.render({
          canvasContext: offCtx,
          viewport,
          transform:
            outputScale !== 1
              ? [outputScale, 0, 0, outputScale, 0, 0]
              : undefined,
        });

        const renderPromise = task.promise;
        const timeoutPromise = new Promise<void>((_, reject) => {
          renderTimeout = setTimeout(() => {
            try {
              task?.cancel();
            } catch (e) {}
            reject(new Error("Render timeout"));
          }, 30000);
        });

        await Promise.race([renderPromise, timeoutPromise]);
        if (renderTimeout) clearTimeout(renderTimeout);
        if (cancelled) return;

        const textContent = await page.getTextContent();
        const lines = buildTextLines(
          textContent.items as any[],
          viewport,
          pdfjsLib.Util,
        );

        if (!cancelled) {
          setTextLines(lines);
          latestRef.current.onTextLayerStatus?.(lines.length > 0);
        }

        const visible = canvasRef.current;
        const visibleCtx = visible?.getContext("2d", { alpha: false });
        if (!visible || !visibleCtx) return;

        visible.width = offscreen.width;
        visible.height = offscreen.height;
        visibleCtx.drawImage(offscreen, 0, 0);
        displayedKeyRef.current = currentKey;

        setDisplayed({
          key: currentKey,
          pageNumber,
          width: cssWidth,
          height: cssHeight,
        });
        cacheRef.current.set(currentKey, {
          canvas: offscreen,
          cssWidth,
          cssHeight,
          textLines: lines,
        });
        offscreen = null;
        prefetchPages(loadedDoc, pageNumber);
      } catch (error: any) {
        if (renderTimeout) clearTimeout(renderTimeout);
        if (getPageTimeout) clearTimeout(getPageTimeout);
        if (error.message === "Transport destroyed") return;
        if (!cancelled && error?.name !== "RenderingCancelledException") {
          console.error("Render error:", error);
          setErrorKey(currentKey);
        }
      } finally {
        setIsRendering(false);
        if (renderTimeout) clearTimeout(renderTimeout);
        if (getPageTimeout) clearTimeout(getPageTimeout);
        if (offscreen) {
          offscreen.width = 0;
          offscreen.height = 0;
        }
        if (page && cancelled) page.cleanup();
      }
    };

    inflightRef.current = run();

    return () => {
      cancelled = true;
      if (renderTimeout) clearTimeout(renderTimeout);
      if (getPageTimeout) clearTimeout(getPageTimeout);
      if (task) {
        try {
          task.cancel();
        } catch (e) {}
      }
    };
  }, [loadedDoc, requestKey, currentPage, scale, prefetchPages]);

  useEffect(() => {
    if (
      !requestKey ||
      displayed?.key !== requestKey ||
      revealedKey === requestKey
    )
      return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setRevealedKey(requestKey));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [displayed, requestKey, revealedKey]);

  const handleNextPage = useCallback(() => {
    if (isNavigationLocked) return;
    if (loadedDoc && currentPage < loadedDoc.doc.numPages)
      setCurrentPage(currentPage + 1);
  }, [loadedDoc, currentPage, setCurrentPage, isNavigationLocked]);

  const handlePrevPage = useCallback(() => {
    if (isNavigationLocked) return;
    if (currentPage <= 1) return;
    if (isActive) {
      pendingBackResolveRef.current?.(false);
      pendingBackResolveRef.current = null;
      setPendingBackPage(currentPage - 1);
      setShowBackModal(true);
      setConfirmText("");
      setConfirmError(false);
      setTimeout(() => inputRef.current?.focus(), 150);
    } else {
      setCurrentPage(currentPage - 1);
    }
  }, [currentPage, isActive, setCurrentPage, isNavigationLocked]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let isScrolling = false;
    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        const zoomStep = 0.1;
        if (e.deltaY < 0) {
          changeScale(Math.min(3, scale + zoomStep));
        } else {
          changeScale(Math.max(0.5, scale - zoomStep));
        }
        return;
      }

      e.preventDefault();
      if (isNavigationLocked) return;
      if (isActive) return;
      if (isScrolling) return;

      if (e.deltaY > 0) handleNextPage();
      else if (e.deltaY < 0) handlePrevPage();

      isScrolling = true;
      setTimeout(() => {
        isScrolling = false;
      }, 400);
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [
    isActive,
    isNavigationLocked,
    handleNextPage,
    handlePrevPage,
    scale,
    changeScale,
  ]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!paneFocused) return;
      if (showBackModal || showGoToPageModal) return;
      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      )
        return;
      if (isNavigationLocked) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        handleNextPage();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        handlePrevPage();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    handleNextPage,
    handlePrevPage,
    showBackModal,
    showGoToPageModal,
    isNavigationLocked,
    paneFocused,
  ]);

  const cancelBackNavigation = () => {
    setShowBackModal(false);
    setPendingBackPage(null);
    pendingBackResolveRef.current?.(false);
    pendingBackResolveRef.current = null;
  };

  const handleConfirmBack = () => {
    if (confirmText === REQUIRED_PHRASE) {
      setShowBackModal(false);
      setCurrentPage(pendingBackPage ?? currentPage - 1);
      setPendingBackPage(null);
      pendingBackResolveRef.current?.(true);
      pendingBackResolveRef.current = null;
    } else {
      setConfirmError(true);
      setConfirmText("");
      inputRef.current?.focus();
    }
  };

  const handleIncrement = useCallback(() => {
    if (!loadedDoc) return;
    setGoToPageValue((prev) => {
      if (prev === "") return "1";
      const current = parseInt(prev, 10) || 1;
      if (current < loadedDoc.doc.numPages) return (current + 1).toString();
      return prev;
    });
  }, [loadedDoc]);

  const handleDecrement = useCallback(() => {
    setGoToPageValue((prev) => {
      if (prev === "") return "1";
      const current = parseInt(prev, 10) || 1;
      if (current > 1) return (current - 1).toString();
      return prev;
    });
  }, []);

  const startContinuousChange = (dir: "up" | "down") => {
    if (dir === "up") handleIncrement();
    else handleDecrement();

    holdTimeout.current = setTimeout(() => {
      holdInterval.current = setInterval(() => {
        if (dir === "up") handleIncrement();
        else handleDecrement();
      }, 80);
    }, 400);
  };

  const stopContinuousChange = useCallback(() => {
    if (holdTimeout.current) clearTimeout(holdTimeout.current);
    if (holdInterval.current) clearInterval(holdInterval.current);
    holdTimeout.current = null;
    holdInterval.current = null;
  }, []);

  useEffect(() => {
    if (!showGoToPageModal) stopContinuousChange();
    return () => stopContinuousChange();
  }, [showGoToPageModal, stopContinuousChange]);

  const handleGoToPage = () => {
    if (!loadedDoc || isNavigationLocked) return;
    const inputVal = goToPageInputRef.current?.value;
    let page = parseInt(inputVal || goToPageValue, 10);
    if (isNaN(page) || page < 1) page = 1;
    if (page > loadedDoc.doc.numPages) page = loadedDoc.doc.numPages;

    setCurrentPage(page);
    setShowGoToPageModal(false);
    stopContinuousChange();
  };

  useEffect(() => {
    if (showGoToPageModal) {
      setGoToPageValue("");
      setTimeout(() => goToPageInputRef.current?.focus(), 150);
    }
  }, [showGoToPageModal]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!fileData && !isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (!fileData && onDropPdf) {
      const file = e.dataTransfer.files?.[0];
      if (file) onDropPdf(file);
    }
  };

  if (!fileData) {
    return (
      <EmptyWorkspace
        variant="reader"
        onOpenPdf={() => onOpenPdf?.()}
        onNewPage={() => onOpenNewDocument?.()}
        onDropPdf={(file) => onDropPdf?.(file)}
      />
    );
  }

  const hasRenderError = errorKey !== null && errorKey === requestKey;

  return (
    <div
      ref={viewerRef}
      className="w-full h-full flex flex-col relative overflow-hidden transition-colors duration-500 ease-in-out"
      style={{ backgroundColor: canvasBg }}
    >
      <SideRail>
        <div className="mg-theme-border bg-nm-panel border border-nm-edge p-1.5 rounded-2xl flex flex-col gap-1 items-center shadow-nm-raised transition-all duration-300 hover:bg-nm-raise group/panel w-full shrink-0">
          <button
            onClick={toggleFullscreen}
            data-tip={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            className="mg-tip p-2 rounded-xl text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise transition-all duration-200 flex items-center justify-center w-full"
          >
            {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
          </button>
          <div className="h-px w-full bg-nm-line group-hover/panel:bg-nm-line my-0.5 transition-colors" />
          <ColorPicker
            color={canvasBg || "#ffffff"}
            onChange={onCanvasBgChange}
            trigger={
              <div
                data-tip="Canvas background"
                className="mg-tip p-2 rounded-xl text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise transition-all duration-200 flex items-center justify-center w-full"
              >
                <Palette size={18} />
              </div>
            }
          />
          <div className="h-px w-full bg-nm-line group-hover/panel:bg-nm-line my-0.5 transition-colors" />
          <button
            onClick={() => changeScale(Math.min(3, scale + 0.2))}
            data-tip={"Zoom in"}
            className="mg-tip p-2 rounded-xl text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise transition-all duration-200 flex items-center justify-center w-full"
          >
            <ZoomIn size={18} />
          </button>
          <button
            onClick={() => changeScale(Math.max(0.5, scale - 0.2))}
            data-tip={"Zoom out"}
            className="mg-tip p-2 rounded-xl text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise transition-all duration-200 flex items-center justify-center w-full"
          >
            <ZoomOut size={18} />
          </button>
          <button
            onClick={() => changeScale(DEFAULT_SCALE)}
            data-tip={"Reset zoom"}
            className="mg-tip p-2 rounded-xl text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise transition-all duration-200 flex items-center justify-center w-full"
          >
            <RotateCcw size={18} />
          </button>
        </div>

        {loadedDoc && (
          <>
            <div className="mg-theme-border bg-nm-panel border border-nm-edge p-1.5 rounded-2xl flex flex-col gap-1 shadow-nm-raised items-center transition-all duration-300 hover:bg-nm-raise group/panel w-full shrink-0">
              <button
                onClick={handlePrevPage}
                disabled={currentPage === 1 || isNavigationLocked}
                data-tip={"Previous page\nArrow Up"}
                className={`mg-tip p-2 rounded-xl transition-all duration-200 flex items-center justify-center w-full
                  ${
                    currentPage === 1 || isNavigationLocked
                      ? "text-nm-faint group-hover/panel:text-nm-muted cursor-not-allowed"
                      : "text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise active:scale-95"
                  }`}
              >
                <ChevronUp size={18} />
              </button>
              <div className="h-px w-full bg-nm-line group-hover/panel:bg-nm-line my-0.5 transition-colors" />
              <button
                onClick={handleNextPage}
                disabled={
                  currentPage === loadedDoc.doc.numPages || isNavigationLocked
                }
                data-tip={"Next page\nArrow Down"}
                className={`mg-tip p-2 rounded-xl transition-all duration-200 flex items-center justify-center w-full
                  ${
                    currentPage === loadedDoc.doc.numPages || isNavigationLocked
                      ? "text-nm-faint group-hover/panel:text-nm-muted cursor-not-allowed"
                      : "text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise active:scale-95"
                  }`}
              >
                <ChevronDown size={18} />
              </button>
            </div>

            <button
              onClick={() => setShowGoToPageModal(true)}
              disabled={isNavigationLocked}
              data-tip={"Go to page"}
              className={`mg-theme-border mg-tip bg-nm-panel border border-nm-edge p-2 rounded-2xl shadow-nm-raised transition-all duration-300 flex items-center justify-center w-full shrink-0
                ${
                  isNavigationLocked
                    ? "text-nm-faint cursor-not-allowed"
                    : "text-nm-muted hover:text-nm-text hover:bg-nm-raise"
                }`}
            >
              <Hash size={18} className="block" />
            </button>
          </>
        )}

        {onOpenNote && (
          <button
            onClick={onOpenNote}
            data-tip={"Page notes\nCtrl+T"}
            className="mg-theme-border mg-tip bg-nm-panel border border-nm-edge p-2 rounded-2xl shadow-nm-raised transition-all duration-300 text-nm-muted hover:text-nm-text hover:bg-nm-raise flex items-center justify-center w-full shrink-0"
          >
            <span className="relative inline-flex">
              <Type size={18} />
              {hasPageNote && (
                <span
                  aria-label="This page has a note"
                  title="This page has a note"
                  className="absolute -top-1.5 -right-2 z-20 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-nm-panel bg-amber-400 text-[9px] font-extrabold leading-none text-[#211600] shadow-sm"
                >
                  !
                </span>
              )}
            </span>
          </button>
        )}

        {/* Minimized Page Visibility — sits under # / T in the side rail, accent fill + contrast ink */}
        {studyVisibilityEnabled && loadedDoc && paneFocused && studyStripStateLoadedKey === studyStripStateKey && studyStripMinimized && (
          <button
            type="button"
            onClick={() => setStudyStripMinimizedPersisted(false)}
            data-tip={"Page visibility"}
            aria-label="Show page visibility strip"
            className="mg-theme-border mg-tip border border-nm-edge p-2 rounded-2xl shadow-nm-raised transition-all duration-300 flex items-center justify-center w-full shrink-0 bg-nm-accent text-[rgb(var(--nm-accent-ink))] hover:brightness-110 active:scale-95"
          >
            <Images size={18} className="block" />
          </button>
        )}
      </SideRail>

      <ToolbarDock slot="bottom" />
      <ToolbarDock slot="free" />

      <div
        ref={containerRef}
        className="flex-1 w-full h-full relative flex items-center justify-center overflow-hidden"
      >
        <div className="p-8">
          <div
            className="relative bg-white ring-1 ring-black/5"
            style={{
              width: displayed?.width ?? 0,
              height: displayed?.height ?? 0,
            }}
          >
            <canvas
              ref={canvasRef}
              className="block"
              style={{
                width: displayed?.width ?? 0,
                height: displayed?.height ?? 0,
              }}
            />
          </div>
        </div>

        {displayed && containerSize.width > 0 && (
          <div className="absolute inset-0 z-10">
            <PdfDrawingLayer
              filePath={filePath || ""}
              pageNumber={displayed.pageNumber}
              width={containerSize.width}
              height={containerSize.height}
              pdfWidth={displayed.width}
              pdfHeight={displayed.height}
              textLines={textLines}
            />
          </div>
        )}
      </div>

      {studyVisibilityEnabled && loadedDoc && paneFocused && studyStripStateLoadedKey === studyStripStateKey && !studyStripMinimized && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-[70] flex justify-center px-3">
            <div className="pointer-events-auto w-full max-w-[560px] rounded-2xl border border-nm-edge bg-nm-panel/95 p-2.5 shadow-nm-float backdrop-blur-md">
              <div className="mb-2 flex items-center justify-between gap-3 px-1">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide text-nm-muted"><Eye size={13} className="text-nm-accent" />PAGE VISIBILITY</div>
                <div className="flex items-center gap-2">
                  <div className="font-mono text-[11px] font-semibold tabular-nums text-nm-text">Page {currentPage} <span className="font-normal text-nm-dim">of {loadedDoc.doc.numPages}</span></div>
                  <button
                    type="button"
                    onClick={() => setStudyStripMinimizedPersisted(true)}
                    aria-label="Minimize page visibility strip"
                    title="Minimize"
                    className="flex h-6 w-6 items-center justify-center rounded-full border border-nm-edge text-nm-muted transition-colors hover:border-nm-accent/50 hover:bg-nm-accent/10 hover:text-nm-accent"
                  >
                    <ChevronDown size={14} />
                  </button>
                </div>
              </div>
              <div className="flex items-end justify-center gap-2 sm:gap-3">
                {studyThumbnails.map((thumbnail) => {
                  const selected = thumbnail.pageNumber === currentPage;
                  return <button key={`${loadedDoc.id}-${thumbnail.pageNumber}`} type="button" onClick={() => navigateFromStudyStrip(thumbnail.pageNumber)}
                    disabled={thumbnail.pageNumber < currentPage && isNavigationLocked}
                    aria-current={selected ? "page" : undefined} aria-label={`Go to PDF page ${thumbnail.pageNumber}`}
                    className={`group flex min-w-0 flex-1 max-w-[88px] flex-col items-center gap-1 rounded-xl p-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${selected ? "bg-nm-accent/10 ring-1 ring-nm-accent/60" : "hover:bg-nm-raise"}`}>
                    <span className={`flex h-[84px] w-full items-center justify-center overflow-hidden rounded-md border bg-white ${selected ? "border-nm-accent" : "border-nm-edge"}`}>
                      <img src={thumbnail.src} alt={`Preview of page ${thumbnail.pageNumber}`} loading="lazy" decoding="async" draggable={false} className="max-h-full max-w-full object-contain" />
                    </span>
                    <span className={`text-[10px] font-semibold tabular-nums ${selected ? "text-nm-accent" : "text-nm-muted"}`}>{thumbnail.pageNumber}</span>
                  </button>;
                })}
                {studyThumbnails.length === 0 && <div className="flex h-[102px] items-center text-[10px] text-nm-dim">Preparing nearby page previews…</div>}
              </div>
              <div className="mt-1 flex items-center gap-2 px-1">
                <ChevronLeft size={13} className="shrink-0 text-nm-dim" />
                <input aria-label="Browse PDF pages" type="range" min={1} max={loadedDoc.doc.numPages} value={studyScrubPage}
                  onChange={(event) => setStudyScrubPage(Number(event.target.value))}
                  onPointerUp={() => navigateFromStudyStrip(studyScrubPage)} onKeyUp={() => navigateFromStudyStrip(studyScrubPage)}
                  className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[rgb(var(--nm-accent))]" />
                <ChevronRight size={13} className="shrink-0 text-nm-dim" />
              </div>
            </div>
          </div>
      )}

      {/* ✅ لودینگ شیشه‌ای مدرن با لوگوی وسط و فضای بازتر */}
      {showLoadingSpinner && (
        <div className="absolute inset-0 z-[999] flex items-center justify-center bg-black/55 transition-all duration-500 animate-in fade-in">
          <div className="relative flex flex-col items-center justify-center p-10 bg-nm-panel border border-nm-edge rounded-3xl shadow-nm-float">
            {hasRenderError ? (
              <div className="flex flex-col items-center gap-3">
                <ShieldAlert size={32} className="text-rose-500" />
                <Typography
                  variant="microLabel"
                  className="text-rose-400 tracking-widest font-medium"
                >
                  Failed to render page
                </Typography>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-8">
                {/* لودر نئونی بزرگتر با لوگوی وسط */}
                <div className="relative w-24 h-24 flex items-center justify-center">
                  <div className="absolute inset-0 border-[3px] border-nm-edge rounded-full"></div>
                  <div className="absolute inset-0 border-[3px] border-t-[rgb(var(--nm-accent))] border-r-[rgb(var(--nm-accent))] rounded-full animate-[spin_1s_ease-in-out_infinite] shadow-nm-glow"></div>
                  <div className="absolute inset-[6px] border-[2px] border-b-[rgb(var(--nm-accent)/0.55)] border-l-[rgb(var(--nm-accent)/0.55)] rounded-full animate-[spin_1.5s_ease-in-out_infinite_reverse]"></div>

                  <img
                    src="/logo.png"
                    alt="MARGYN Logo"
                    className="w-12 h-12 object-contain drop-shadow-nm-glow-sm z-10"
                  />
                </div>

                <div className="flex flex-col items-center gap-1">
                  <Typography
                    variant="button"
                    className="text-nm-text tracking-[0.2em] uppercase text-sm"
                  >
                    Rendering Page
                  </Typography>
                  <span className="text-nm-dim text-xs font-mono">
                    Please wait
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {showBackModal && (
        <ModalPortal>
        <div className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 transition-all duration-300">
          <div className="bg-nm-panel border border-rose-500/30 p-8 rounded-3xl shadow-nm-float w-full max-w-lg flex flex-col items-center text-center animate-in fade-in zoom-in-95 duration-200">
            <div className="w-16 h-16 bg-rose-500/10 rounded-full flex items-center justify-center mb-6 shadow-inner">
              <ShieldAlert size={32} className="text-rose-500" />
            </div>
            <Typography
              variant="pageTitle"
              as="h2"
              className="text-nm-text mb-2 font-semibold tracking-tight"
            >
              Break Your Focus?
            </Typography>
            <Typography
              variant="body"
              as="p"
              className="text-nm-muted mb-8 max-w-sm leading-relaxed"
            >
              Going back breaks your flow. If you absolutely must, type the
              following phrase in <strong>ALL CAPITAL LETTERS</strong>:
            </Typography>
            <div className="w-full bg-nm-deep border border-nm-edge rounded-2xl p-4 mb-6 flex items-center justify-center gap-3 select-none">
              <Lock size={16} className="text-nm-dim" />
              <span className="text-nm-text font-mono text-base font-bold tracking-widest">
                {REQUIRED_PHRASE}
              </span>
            </div>
            <input
              ref={inputRef}
              type="text"
              value={confirmText}
              onChange={(e) => {
                setConfirmText(e.target.value);
                setConfirmError(false);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") handleConfirmBack();
              }}
              onPaste={(e) => e.preventDefault()}
              onCopy={(e) => e.preventDefault()}
              onCut={(e) => e.preventDefault()}
              onDrop={(e) => e.preventDefault()}
              onContextMenu={(e) => e.preventDefault()}
              autoComplete="off"
              spellCheck="false"
              placeholder="TYPE HERE (UPPERCASE ONLY)"
              className={`w-full px-5 py-4 rounded-xl bg-nm-raise border-2 outline-none transition-all text-center text-lg font-mono tracking-widest shadow-sm ${confirmError ? "border-rose-400 focus:border-rose-500 text-rose-600 placeholder-rose-300 animate-shake" : "border-nm-edge focus:border-rose-500/50 text-nm-text"}`}
            />
            {confirmError && (
              <Typography
                variant="caption"
                className="text-rose-500 mt-3 font-medium animate-pulse"
              >
                Incorrect. You must type it exactly as shown (ALL CAPS).
              </Typography>
            )}
            <div className="flex gap-4 w-full mt-8">
              <button
                onClick={cancelBackNavigation}
                className="flex-1 px-4 py-3.5 rounded-xl bg-nm-raise text-nm-muted hover:text-nm-text hover:bg-nm-line border border-nm-edge transition-all font-medium active:scale-[0.98]"
              >
                Keep Focusing
              </button>
              <button
                onClick={handleConfirmBack}
                className="flex-1 px-4 py-3.5 rounded-xl bg-rose-500 text-white hover:bg-rose-600 transition-all font-medium shadow-nm-glow active:scale-[0.98]"
              >
                Go Back
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {showGoToPageModal && (
        <ModalPortal>
        <div className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 transition-all duration-300">
          <div className="bg-nm-panel border border-nm-accent/30 p-8 rounded-3xl shadow-nm-float w-full max-w-sm flex flex-col items-center text-center animate-in fade-in zoom-in-95 duration-200">
            <div className="w-16 h-16 bg-nm-accent/10 rounded-full flex items-center justify-center mb-6 shadow-inner">
              <Hash size={32} className="text-nm-accent" />
            </div>
            <Typography
              variant="pageTitle"
              as="h2"
              className="text-nm-text mb-2 font-semibold tracking-tight"
            >
              Go to Page
            </Typography>
            <Typography
              variant="body"
              as="p"
              className="text-nm-muted mb-8 leading-relaxed"
            >
              Enter the page number you want to jump to.
            </Typography>
            <div className="w-full flex items-center bg-nm-raise border-2 border-nm-edge focus-within:border-nm-accent/50 rounded-xl transition-all shadow-sm overflow-hidden mb-8">
              <input
                ref={goToPageInputRef}
                type="number"
                value={goToPageValue}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "") {
                    setGoToPageValue("");
                    return;
                  }
                  let num = parseInt(val, 10);
                  if (isNaN(num)) {
                    setGoToPageValue("");
                    return;
                  }
                  if (num < 1) num = 1;
                  if (loadedDoc && num > loadedDoc.doc.numPages) {
                    num = loadedDoc.doc.numPages;
                  }
                  setGoToPageValue(num.toString());
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") handleGoToPage();
                  if (e.key === "Escape") setShowGoToPageModal(false);
                }}
                autoFocus
                className="flex-1 w-full px-5 py-4 bg-transparent outline-none text-center text-xl font-mono tracking-widest text-nm-text [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <div className="flex flex-col h-full border-l border-nm-edge shrink-0 bg-nm-raise">
                <button
                  onMouseDown={() => startContinuousChange("up")}
                  onMouseUp={stopContinuousChange}
                  onMouseLeave={stopContinuousChange}
                  onTouchStart={() => startContinuousChange("up")}
                  onTouchEnd={stopContinuousChange}
                  className="flex-1 px-3.5 hover:bg-nm-raise text-nm-muted hover:text-nm-text transition-colors flex items-center justify-center border-b border-nm-edge active:bg-nm-raise"
                  tabIndex={-1}
                >
                  <ChevronUp size={18} />
                </button>
                <button
                  onMouseDown={() => startContinuousChange("down")}
                  onMouseUp={stopContinuousChange}
                  onMouseLeave={stopContinuousChange}
                  onTouchStart={() => startContinuousChange("down")}
                  onTouchEnd={stopContinuousChange}
                  className="flex-1 px-3.5 hover:bg-nm-raise text-nm-muted hover:text-nm-text transition-colors flex items-center justify-center active:bg-nm-raise"
                  tabIndex={-1}
                >
                  <ChevronDown size={18} />
                </button>
              </div>
            </div>
            <div className="flex gap-4 w-full">
              <button
                onClick={() => setShowGoToPageModal(false)}
                className="flex-1 px-4 py-3.5 rounded-xl bg-nm-raise text-nm-muted hover:text-nm-text hover:bg-nm-line border border-nm-edge transition-all font-medium active:scale-[0.98]"
              >
                Cancel
              </button>
              <button
                onClick={handleGoToPage}
                disabled={isNavigationLocked}
                className={`flex-1 px-4 py-3.5 rounded-xl transition-all font-medium active:scale-[0.98] ${isNavigationLocked ? "bg-nm-accent/50 text-nm-muted cursor-not-allowed shadow-none" : "bg-nm-accent text-white hover:bg-nm-accent/90 shadow-nm-glow"}`}
              >
                Go
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}
