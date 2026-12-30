"use client";

import React, { useEffect, useRef, useState } from "react";
import { AiPanelHost } from "../ai/AiPanelHost";
import { ChevronLeft, ChevronRight, EyeOff } from "lucide-react";
import { OpenTab } from "../TabsBar";
import MarginCanvas from "../reader/MarginCanvas";
import PdfViewer from "../reader/PdfViewer";
import BlankPageViewer from "../reader/BlankPageViewer";
import InfiniteCanvasViewer from "../reader/InfiniteCanvasViewer"; // ✅ NEW
import LibraryView from "../LibraryView";
import HistoryView from "../HistoryView";
import SettingsView from "../SettingsView";
import SplitView from "../reader/SplitView";
import { PaneScope } from "../reader/PaneContext";
import { WelcomeScreen } from "./WelcomeScreen";
import ChatWorkspace, { type ChatOpenDocument } from "@/components/chat/ChatWorkspace";

/** localStorage key that remembers the margin width (fraction of the reader width). */
const MARGIN_FRAC_KEY = "margyn_margin_frac";
const DEFAULT_MARGIN_FRAC = 0.4;
/**
 * Preferred minimum margin width — matches AI assistant MIN_W_PREF (560)
 * so both side panels feel the same when dragged to their floor.
 * Never forced above the live max (50% of reader / leave SLIDE_MIN_PX for the slide).
 */
const MARGIN_MIN_PREF_PX = 560;
/** The slide area never gets narrower than this while the margin is dragged wider. */
const SLIDE_MIN_PX = 320;
/** Hit area of the drag handle on the margin's right edge (CSS px). */
const HANDLE_PX = 8;
const MIN_SCALE = 0.5;
const MAX_SCALE = 3;
/**
 * Margin width as CSS. Resolved against <main>'s width, so it follows window
 * resizes proportionally and is clamped by the browser itself.
 * Soft min: prefer 560px (same as AI panel) but never exceed the 50% ceiling.
 */
/** Margin may grow up to half the reader width (never more). */
const MARGIN_W_CSS = `clamp(min(${MARGIN_MIN_PREF_PX}px, min(50%, calc(100% - ${SLIDE_MIN_PX}px))), calc(var(--margin-frac) * 100%), min(50%, calc(100% - ${SLIDE_MIN_PX}px)))`;

interface AppReaderProps {
  view: "home" | "reader" | "library" | "history" | "chat" | "settings";
  pdfData: Uint8Array | null;
  activeTab: OpenTab | undefined;
  isMarginOpen: boolean;
  setIsMarginOpen: (v: boolean) => void;
  activeFilePath: string;
  totalPages: number;
  activeCanvasBg: string;
  setTotalPages: (v: number) => void;
  setOpenTabs: React.Dispatch<React.SetStateAction<OpenTab[]>>;
  activeTabId: string | null;
  handleDeleteBlankPage: (page: number) => void;
  activeScale: number;
  handleCanvasBgChange: (color: string) => void;
  handleScaleChange: (scale: number) => void;
  setHasText: (v: boolean) => void;
  handleDropPdf: (file: File) => void;
  handleOpenPdf: () => void;
  activeFileName: string;
  syncSessionWithFile: (path: string) => void;
  handleSelectLibraryFile: (path: string) => void;
  handleImportProject: () => void;
  onOpenNote: () => void;
  hasPageNote: boolean;
  // ── split view ──
  splitTabs: OpenTab[];
  splitSizes: number[];
  onSplitSizesChange: (sizes: number[]) => void;
  onFocusPane: (id: string) => void;
  onPaneScaleChange: (tabId: string, filePath: string, scale: number) => void;
  onPaneCanvasBgChange: (tabId: string, filePath: string, color: string) => void;
  onPaneDocumentLoad: (tabId: string, pages: number) => void;
  onPaneBlankPageAdded: (tabId: string, total: number) => void;
  getSavedPage: (filePath: string) => number | undefined;
  onNavigateToAiResultLocation: (filePath: string | null, page: number) => Promise<boolean>;
  openDocuments: ChatOpenDocument[];
  currentPage: number;
  onOpenPdf: () => void;
  onOpenNewDocument: () => void;
  activeProjectPath?: string | null;
}

export const AppReader: React.FC<AppReaderProps> = ({
  view,
  pdfData,
  activeTab,
  isMarginOpen,
  setIsMarginOpen,
  activeFilePath,
  totalPages,
  activeCanvasBg,
  setTotalPages,
  setOpenTabs,
  activeTabId,
  handleDeleteBlankPage,
  activeScale,
  handleCanvasBgChange,
  handleScaleChange,
  setHasText,
  handleDropPdf,
  handleOpenPdf,
  activeFileName,
  syncSessionWithFile,
  handleSelectLibraryFile,
  handleImportProject,
  onOpenNote,
  hasPageNote,
  splitTabs,
  splitSizes,
  onSplitSizesChange,
  onFocusPane,
  onPaneScaleChange,
  onPaneCanvasBgChange,
  onPaneDocumentLoad,
  onPaneBlankPageAdded,
  getSavedPage,
  onNavigateToAiResultLocation,
  openDocuments,
  currentPage,
  onOpenPdf,
  onOpenNewDocument,
  activeProjectPath = null,
}) => {
  const isSplit = view === "reader" && splitTabs.length > 1;

  // Quiz proctor: blur the slide while an attempt is in progress so the
  // learner cannot read the source page and answer at the same time.
  const [quizProctor, setQuizProctor] = useState(false);
  useEffect(() => {
    const onProctor = (event: Event) => {
      const detail = (event as CustomEvent<{ active?: boolean }>).detail;
      setQuizProctor(!!detail?.active);
    };
    window.addEventListener("margyn-quiz-proctor", onProctor as EventListener);
    return () => window.removeEventListener("margyn-quiz-proctor", onProctor as EventListener);
  }, []);
  useEffect(() => {
    if (view !== "reader") setQuizProctor(false);
  }, [view]);

  // ── resizable margin ──
  const mainRef = useRef<HTMLElement>(null);
  const marginRef = useRef<HTMLDivElement>(null);
  const slideRef = useRef<HTMLDivElement>(null);
  const [marginFrac, setMarginFrac] = useState(DEFAULT_MARGIN_FRAC);
  const marginFracRef = useRef(DEFAULT_MARGIN_FRAC);
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef<{
    x0: number;
    x: number;
    w0: number;
    total: number;
    slide0: number;
    raf: number;
  } | null>(null);

  useEffect(() => {
    try {
      const v = parseFloat(localStorage.getItem(MARGIN_FRAC_KEY) ?? "");
      if (isFinite(v) && v > 0.05) {
        // Never restore a margin wider than half the reader.
        const clamped = Math.min(0.5, Math.max(0.05, v));
        marginFracRef.current = clamped;
        setMarginFrac(clamped);
      }
    } catch {}
  }, []);

  useEffect(
    () => () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      if (dragRef.current?.raf) cancelAnimationFrame(dragRef.current.raf);
    },
    [],
  );

  const writeFrac = (frac: number) => {
    const clamped = Math.min(0.5, Math.max(0, frac));
    marginFracRef.current = clamped;
    mainRef.current?.style.setProperty("--margin-frac", String(clamped));
  };

  /**
   * After the margin changed the slide area grew / shrank. Scale the slide by
   * the same ratio so the page keeps filling the area proportionally.
   * (Only for a single PDF; split panes simply resize.)
   */
  const rescaleSlide = (slideBefore: number) => {
    if (isSplit || !activeTab || activeTab.isBlank || activeTab.isInfinite)
      return;
    const slideAfter = slideRef.current?.clientWidth ?? 0;
    if (slideBefore <= 0 || slideAfter <= 0) return;
    const ratio = slideAfter / slideBefore;
    if (Math.abs(ratio - 1) < 0.01) return;
    const next = Math.min(
      MAX_SCALE,
      Math.max(MIN_SCALE, Math.round(activeScale * ratio * 100) / 100),
    );
    if (next !== activeScale) handleScaleChange(next);
  };

  const persistFrac = () => {
    setMarginFrac(marginFracRef.current);
    try {
      localStorage.setItem(MARGIN_FRAC_KEY, String(marginFracRef.current));
    } catch {}
  };

  const applyDrag = () => {
    const d = dragRef.current;
    if (!d) return;
    d.raf = 0;
    const max = Math.max(0, Math.min(d.total * 0.5, d.total - SLIDE_MIN_PX));
    const min = Math.min(MARGIN_MIN_PREF_PX, max);
    const w = Math.min(max, Math.max(min, d.w0 + d.x - d.x0));
    writeFrac(w / d.total);
  };

  const onHandleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const main = mainRef.current;
    const margin = marginRef.current;
    if (!main || !margin) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      x0: e.clientX,
      x: e.clientX,
      w0: margin.offsetWidth,
      total: Math.max(1, main.clientWidth),
      slide0: slideRef.current?.clientWidth ?? 0,
      raf: 0,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setResizing(true);
  };

  const onHandleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    d.x = e.clientX;
    if (!d.raf) d.raf = requestAnimationFrame(applyDrag);
  };

  const onHandleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.raf) cancelAnimationFrame(d.raf);
    d.x = e.clientX;
    applyDrag();
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    setResizing(false);
    persistFrac();
    rescaleSlide(d.slide0);
  };

  const onHandleReset = () => {
    const slide0 = slideRef.current?.clientWidth ?? 0;
    writeFrac(DEFAULT_MARGIN_FRAC);
    persistFrac();
    rescaleSlide(slide0);
  };

  const renderPane = (tab: OpenTab) => {
    const focused = tab.id === activeTabId;
    return (
      <PaneScope
        focused={focused}
        filePath={tab.filePath}
        getSavedPage={getSavedPage}
      >
        {tab.isInfinite ? (
          <InfiniteCanvasViewer
            filePath={tab.filePath}
            canvasBg={tab.canvasBg}
            onCanvasBgChange={(c) =>
              onPaneCanvasBgChange(tab.id, tab.filePath, c)
            }
            initialScale={tab.scale}
            onScaleChange={(s) => onPaneScaleChange(tab.id, tab.filePath, s)}
          />
        ) : tab.isBlank ? (
          <BlankPageViewer
            filePath={tab.filePath}
            initialPages={tab.totalPages || 1}
            canvasBg={tab.canvasBg}
            onCanvasBgChange={(c) =>
              onPaneCanvasBgChange(tab.id, tab.filePath, c)
            }
            initialScale={tab.scale}
            onScaleChange={(s) => onPaneScaleChange(tab.id, tab.filePath, s)}
            onPageAdded={(n: number) => onPaneBlankPageAdded(tab.id, n)}
            onDeletePage={handleDeleteBlankPage}
            onOpenNote={onOpenNote}
            hasPageNote={focused && hasPageNote}
          />
        ) : (
          <PdfViewer
            fileData={tab.pdfData}
            filePath={tab.filePath}
            tabId={tab.id}
            initialScale={tab.scale}
            canvasBg={tab.canvasBg}
            onCanvasBgChange={(c) =>
              onPaneCanvasBgChange(tab.id, tab.filePath, c)
            }
            onScaleChange={(s) => onPaneScaleChange(tab.id, tab.filePath, s)}
            onTextLayerStatus={focused ? setHasText : undefined}
            onDocumentLoad={(pages) => onPaneDocumentLoad(tab.id, pages)}
            onDropPdf={handleDropPdf}
            onOpenPdf={handleOpenPdf}
            onOpenNewDocument={onOpenNewDocument}
            onOpenNote={onOpenNote}
            hasPageNote={focused && hasPageNote}
            isCompleted={tab.isCompleted}
          />
        )}
      </PaneScope>
    );
  };

  return (
    <main
      ref={mainRef}
      className="flex-1 flex overflow-hidden relative"
      style={
        {
          "--margin-frac": marginFrac,
          "--margin-w": MARGIN_W_CSS,
        } as React.CSSProperties
      }
    >
      {view === "reader" && (
        <>
          {pdfData && !activeTab?.isBlank && (
            <>
              <div
                ref={marginRef}
                className={`h-full border-nm-edge relative bg-nm-deep flex flex-col shrink-0 overflow-hidden ${isMarginOpen ? "border-r" : "border-r-0"}`}
                style={{ width: isMarginOpen ? "var(--margin-w)" : 0 }}
              >
                {/*
                  FIX: this wrapper used to be `width: var(--margin-w)`. That
                  variable is a percentage-based clamp(), and a percentage
                  resolves against the PARENT's width – so here it was
                  "40% of the margin" (a 40%-of-40% nesting) and the ink
                  canvas only covered a narrow strip of the margin. It now
                  simply fills 100% of the margin; the min-width keeps the
                  canvas from collapsing while the margin is closed (width 0).
                */}
                <div
                  className={`h-full flex flex-col shrink-0 ${isMarginOpen ? "opacity-100" : "opacity-0 pointer-events-none"}`}
                  style={{ width: "100%", minWidth: `min(${MARGIN_MIN_PREF_PX}px, 50%)` }}
                >
                  <div className="flex-1 relative overflow-hidden">
                    <MarginCanvas filePath={activeFilePath} />
                  </div>
                </div>
              </div>

              <button
                onClick={() => setIsMarginOpen(!isMarginOpen)}
                className="absolute top-1/2 -translate-y-1/2 z-50 flex items-center justify-center w-5 h-16 bg-nm-panel border-y border-r border-nm-edge-strong text-nm-dim hover:text-nm-hot hover:bg-nm-raise rounded-r-lg transition-colors duration-200 group"
                style={{
                  left: isMarginOpen ? "calc(var(--margin-w) - 1px)" : "0px",
                }}
              >
                {isMarginOpen ? (
                  <ChevronLeft
                    size={18}
                    className="group-hover:-translate-x-0.5 transition-transform"
                  />
                ) : (
                  <ChevronRight
                    size={18}
                    className="group-hover:translate-x-0.5 transition-transform"
                  />
                )}
              </button>

              {isMarginOpen && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  title="Drag to resize margin · double-click to reset"
                  onPointerDown={onHandleDown}
                  onPointerMove={onHandleMove}
                  onPointerUp={onHandleUp}
                  onPointerCancel={onHandleUp}
                  onLostPointerCapture={onHandleUp}
                  onDoubleClick={onHandleReset}
                  className="absolute top-0 bottom-0 z-[45] cursor-col-resize group/handle"
                  style={{
                    left: `calc(var(--margin-w) - ${HANDLE_PX / 2}px)`,
                    width: HANDLE_PX,
                    touchAction: "none",
                  }}
                >
                  <div
                    className={`absolute inset-y-0 left-1/2 -translate-x-1/2 w-[2px] transition-colors ${
                      resizing
                        ? "bg-nm-accent"
                        : "bg-transparent group-hover/handle:bg-nm-accent/70"
                    }`}
                  />
                </div>
              )}
            </>
          )}

          <div
            ref={slideRef}
            className="flex-1 h-full min-w-0 relative overflow-hidden flex items-center justify-center"
          >
            <div className={`h-full w-full min-h-0 min-w-0 ${quizProctor ? "blur-md scale-[1.01] pointer-events-none select-none" : ""} transition-[filter,transform] duration-300`}>
            {isSplit ? (
              <SplitView
                panes={splitTabs.map((t) => ({
                  id: t.id,
                  node: renderPane(t),
                }))}
                sizes={splitSizes}
                activeId={activeTabId}
                onSizesChange={onSplitSizesChange}
                onFocusPane={onFocusPane}
              />
            ) : activeTab?.isInfinite ? (
              <InfiniteCanvasViewer
                key={activeTabId || "empty"}
                filePath={activeFilePath}
                canvasBg={activeCanvasBg}
                onCanvasBgChange={handleCanvasBgChange}
                initialScale={activeScale}
                onScaleChange={handleScaleChange}
              />
            ) : activeTab?.isBlank ? (
              <BlankPageViewer
                filePath={activeFilePath}
                initialPages={totalPages}
                canvasBg={activeCanvasBg}
                onCanvasBgChange={handleCanvasBgChange}
                initialScale={activeScale}
                onScaleChange={handleScaleChange}
                onPageAdded={(newTotal: number) => {
                  setTotalPages(newTotal);
                  if (activeTabId) {
                    setOpenTabs((prev) =>
                      prev.map((t) =>
                        t.id === activeTabId
                          ? { ...t, totalPages: newTotal }
                          : t,
                      ),
                    );
                  }
                }}
                onDeletePage={handleDeleteBlankPage}
                onOpenNote={onOpenNote}
                hasPageNote={hasPageNote}
              />
            ) : (
              <PdfViewer
                key={activeTabId || "empty"}
                fileData={pdfData}
                filePath={activeFilePath}
                tabId={activeTabId || undefined}
                initialScale={activeScale}
                canvasBg={activeCanvasBg}
                onCanvasBgChange={handleCanvasBgChange}
                onScaleChange={handleScaleChange}
                onTextLayerStatus={setHasText}
                onDocumentLoad={(pages) => {
                  setTotalPages(pages);
                  if (activeTabId) {
                    setOpenTabs((prev) =>
                      prev.map((t) =>
                        t.id === activeTabId ? { ...t, totalPages: pages } : t,
                      ),
                    );
                  }
                }}
                onDropPdf={handleDropPdf}
                onOpenPdf={handleOpenPdf}
                onOpenNewDocument={onOpenNewDocument}
                onOpenNote={onOpenNote}
                hasPageNote={hasPageNote}
                isCompleted={activeTab?.isCompleted}
              />
            )}
            </div>
            {quizProctor && (
              <div
                className="absolute inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-black/35 backdrop-blur-[2px] pointer-events-auto"
                role="status"
                aria-live="polite"
              >
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-nm-panel/90 border border-nm-edge shadow-nm-float">
                  <EyeOff size={28} className="text-nm-text" aria-hidden />
                </div>
                <div className="max-w-xs rounded-2xl border border-nm-edge bg-nm-panel/95 px-4 py-3 text-center shadow-nm-float">
                  <p className="text-sm font-semibold text-nm-text">Source page locked</p>
                  <p className="mt-1 text-[12px] leading-relaxed text-nm-muted">
                    Answer every quiz question to unlock this slide. Looking at the page while testing is disabled.
                  </p>
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new Event("margyn-toggle-ai"))}
                    className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-nm-accent px-3 py-2 text-[12.5px] font-semibold text-white shadow-nm-float transition-transform hover:brightness-110 active:scale-[0.98]"
                  >
                    Continue quiz in AI assistant
                  </button>
                  <p className="mt-2 text-[10.5px] text-nm-dim">
                    Or use the sparkles button · Ctrl+Shift+A
                  </p>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {view === "reader" && (
        <AiPanelHost
          filePath={activeFilePath || null}
          projectPath={activeProjectPath || activeFilePath || null}
          fileName={activeFileName}
          totalPages={totalPages}
          currentPage={currentPage}
          isPdf={!!pdfData && !activeTab?.isBlank && !activeTab?.isInfinite}
          onNavigateToResultLocation={onNavigateToAiResultLocation}
        />
      )}

      {view === "chat" && (
        <div className="relative flex-1 min-h-0 h-full overflow-hidden mg-grid-bg">
          <AiPanelHost
            onDemand
            filePath={activeFilePath || null}
            projectPath={activeProjectPath || activeFilePath || null}
            fileName={activeFileName}
            totalPages={totalPages}
            currentPage={currentPage}
            isPdf={!!pdfData && !activeTab?.isBlank && !activeTab?.isInfinite}
            onNavigateToResultLocation={onNavigateToAiResultLocation}
          />
          <ChatWorkspace
            openDocuments={openDocuments}
            activeFilePath={activeFilePath}
            activeFileName={activeFileName}
            currentPage={currentPage}
            onOpenPdf={handleOpenPdf}
            activeProjectPath={activeProjectPath}
          />
        </div>
      )}

      {view === "home" && (
        <div className="flex-1 h-full overflow-hidden mg-grid-bg">
          <WelcomeScreen onOpenPdf={handleOpenPdf} onDropPdf={handleDropPdf} onNewPage={onOpenNewDocument} />
        </div>
      )}

      {view === "library" && (
        <div className="flex-1 h-full overflow-hidden mg-page-glow mg-grid-bg">
          <LibraryView
            onSelectFile={handleSelectLibraryFile}
            onImportProject={handleImportProject}
          />
        </div>
      )}

      {view === "history" && (
        <div className="flex-1 h-full overflow-hidden mg-page-glow mg-grid-bg">
          <HistoryView
            filePath={activeFilePath}
            fileName={activeFileName}
            onSessionDeleted={() => syncSessionWithFile(activeFilePath)}
          />
        </div>
      )}
      {view === "settings" && (
        <div className="flex-1 h-full overflow-hidden mg-page-glow mg-grid-bg">
          <SettingsView />
        </div>
      )}
    </main>
  );
};
