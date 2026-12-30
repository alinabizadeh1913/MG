"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import PdfDrawingLayer from "./PdfDrawingLayer";
import { ToolbarDock } from "./ToolbarDock";
import { SideRail } from "./SideRail";
import { useToolbarLayout } from "@/providers/ToolbarLayoutProvider";

import {
  Plus,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Trash2,
  Type,
  Maximize,
  Minimize,
  Palette,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import { useSession } from "@/providers/SessionProvider";
import { usePaneFocused } from "./PaneContext";
import ColorPicker from "./ColorPicker";
import { adaptiveBlankDefaultScale } from "@/lib/defaultScale";

interface BlankPageViewerProps {
  filePath: string;
  initialPages?: number;
  canvasBg?: string;
  onCanvasBgChange: (color: string) => void;
  initialScale?: number;
  onScaleChange?: (scale: number) => void;
  onPageAdded: (newTotal: number) => void;
  onDeletePage: (pageNumber: number) => void;
  onOpenNote?: () => void;
  hasPageNote?: boolean;
}

const PAGE_WIDTH = 800;
const PAGE_HEIGHT = 1131;
const DEFAULT_BLANK_SCALE = adaptiveBlankDefaultScale(1);

export default function BlankPageViewer({
  filePath,
  initialPages = 1,
  canvasBg = "#ffffff",
  onCanvasBgChange,
  initialScale = DEFAULT_BLANK_SCALE,
  onScaleChange,
  onPageAdded,
  onDeletePage,
  onOpenNote,
  hasPageNote = false,
}: BlankPageViewerProps) {
  const { currentPage, setCurrentPage } = useSession();
  const paneFocused = usePaneFocused();
  const { placement: toolbarPlacement } = useToolbarLayout();
  const [scale, setScale] = useState(initialScale);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const viewerRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });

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
  }, []);

  useEffect(() => {
    setScale(initialScale);
  }, [initialScale]);

  const changeScale = useCallback(
    (newScale: number) => {
      setScale(newScale);
      if (onScaleChange) onScaleChange(newScale);
    },
    [onScaleChange],
  );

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
    if (currentPage > initialPages) {
      setCurrentPage(initialPages);
    }
  }, [initialPages, currentPage, setCurrentPage]);

  const handleAddPage = () => {
    const newTotal = initialPages + 1;
    onPageAdded(newTotal);
    setCurrentPage(newTotal);
  };

  const handleNextPage = useCallback(() => {
    if (currentPage < initialPages) setCurrentPage(currentPage + 1);
  }, [currentPage, initialPages, setCurrentPage]);

  const handlePrevPage = useCallback(() => {
    if (currentPage > 1) setCurrentPage(currentPage - 1);
  }, [currentPage, setCurrentPage]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let isScrolling = false;

    const handleWheel = (e: WheelEvent) => {
      // ✅ اضافه شد: بررسی Ctrl + Scroll برای زوم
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
      if (isScrolling) return;

      if (e.deltaY > 0) {
        handleNextPage();
      } else if (e.deltaY < 0) {
        handlePrevPage();
      }

      isScrolling = true;
      setTimeout(() => {
        isScrolling = false;
      }, 400);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!paneFocused) return;
      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      )
        return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        handleNextPage();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        handlePrevPage();
      }
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      container.removeEventListener("wheel", handleWheel);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [handleNextPage, handlePrevPage, scale, changeScale, paneFocused]); // ✅ scale و changeScale به وابستگی‌ها اضافه شدند

  const pageW = PAGE_WIDTH * scale;
  const pageH = PAGE_HEIGHT * scale;

  return (
    <div
      ref={viewerRef}
      className="w-full h-full relative flex flex-col overflow-hidden transition-colors duration-500 ease-in-out"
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
            data-tip="Zoom in"
            className="mg-tip p-2 rounded-xl text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise transition-all duration-200 flex items-center justify-center w-full"
          >
            <ZoomIn size={18} />
          </button>
          <button
            onClick={() => changeScale(Math.max(0.5, scale - 0.2))}
            data-tip="Zoom out"
            className="mg-tip p-2 rounded-xl text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise transition-all duration-200 flex items-center justify-center w-full"
          >
            <ZoomOut size={18} />
          </button>
          <button
            onClick={() => changeScale(DEFAULT_BLANK_SCALE)}
            data-tip="Reset zoom"
            className="mg-tip p-2 rounded-xl text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise transition-all duration-200 flex items-center justify-center w-full"
          >
            <RotateCcw size={18} />
          </button>
        </div>

        <div className="mg-theme-border bg-nm-panel border border-nm-edge p-1.5 rounded-2xl flex flex-col gap-1 shadow-nm-raised items-center transition-all duration-300 hover:bg-nm-raise group/panel w-full shrink-0">
          <button
            onClick={handlePrevPage}
            disabled={currentPage === 1}
            data-tip={"Previous page\nArrow Up"}
            className={`mg-tip p-2 rounded-xl transition-all duration-200 flex items-center justify-center w-full
              ${
                currentPage === 1
                  ? "text-nm-faint group-hover/panel:text-nm-muted cursor-not-allowed"
                  : "text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise active:scale-95"
              }`}
          >
            <ChevronUp size={18} />
          </button>
          <div className="h-px w-full bg-nm-line group-hover/panel:bg-nm-line my-0.5 transition-colors" />
          <button
            onClick={handleNextPage}
            disabled={currentPage === initialPages}
            data-tip={"Next page\nArrow Down"}
            className={`mg-tip p-2 rounded-xl transition-all duration-200 flex items-center justify-center w-full
              ${
                currentPage === initialPages
                  ? "text-nm-faint group-hover/panel:text-nm-muted cursor-not-allowed"
                  : "text-nm-muted group-hover/panel:text-nm-text hover:bg-nm-raise active:scale-95"
              }`}
          >
            <ChevronDown size={18} />
          </button>
        </div>

        {initialPages > 1 && (
          <button
            onClick={() => onDeletePage(currentPage)}
            data-tip="Delete this page"
            className="mg-theme-border mg-tip bg-nm-panel border border-nm-edge p-2 rounded-2xl shadow-nm-raised transition-all duration-300 text-nm-muted hover:text-rose-500 hover:bg-nm-raise flex items-center justify-center w-full"
          >
            <Trash2 size={18} />
          </button>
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
      </SideRail>

      <ToolbarDock slot="bottom" />
      <ToolbarDock slot="free" />

      <div
        ref={containerRef}
        className="flex-1 w-full h-full relative flex items-center justify-center overflow-hidden"
      >
        <div className="p-8 z-0">
          <div
            className="relative shadow-2xl ring-1 ring-nm-muted border border-nm-edge"
            style={{
              width: pageW,
              height: pageH,
              backgroundColor: canvasBg,
            }}
          >
            <div className="absolute top-4 left-4 text-nm-muted font-mono text-sm select-none opacity-50 z-20 pointer-events-none tabular-nums">
              {currentPage} / {initialPages}
            </div>
          </div>
        </div>

        {containerSize.width > 0 && (
          <div className="absolute inset-0 z-10">
            <PdfDrawingLayer
              filePath={filePath}
              pageNumber={currentPage}
              width={containerSize.width}
              height={containerSize.height}
              pdfWidth={pageW}
              pdfHeight={pageH}
              textLines={[]}
              onDeletePage={
                initialPages > 1 ? () => onDeletePage(currentPage) : undefined
              }
            />
          </div>
        )}
      </div>

      <div
        className={`absolute left-1/2 -translate-x-1/2 z-50 ${
          toolbarPlacement === "bottom" && paneFocused
            ? "bottom-[84px]"
            : "bottom-12"
        }`}
      >
        <button
          onClick={handleAddPage}
          title="Add New Page"
          className="flex items-center justify-center w-14 h-14 rounded-full bg-nm-panel border border-nm-edge text-nm-muted hover:text-nm-text hover:bg-nm-raise hover:border-nm-accent/50 transition-all duration-300 shadow-nm-float group active:scale-95"
        >
          <Plus
            size={24}
            className="group-hover:text-nm-accent group-hover:scale-110 transition-all duration-300"
          />
        </button>
      </div>
    </div>
  );
}
