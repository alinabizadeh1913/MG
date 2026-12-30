"use client";

import React, { useState, useCallback, useEffect, useRef } from "react";
import { generateFlatPdf, flushPendingInk } from "@/lib/pdfExport";
import { inkPageFor } from "@/lib/inkPage";
import { encryptData, decryptData } from "@/lib/crypto";
import { exportAiForFile, importAiForFile, loadAiSettings, flush as flushAiDb } from "@/db/ai";
import { getPdfDoc } from "@/ai/pdfRegistry";
import { SessionProvider, useSession } from "@/providers/SessionProvider";
import { ToolProvider, useTool } from "@/providers/ToolProvider";
import { useShortcut, useShortcuts } from "@/providers/ShortcutProvider";
import SplashScreen from "../SplashScreen";
import TabsBar, { OpenTab } from "../TabsBar";
import { AppHeader } from "./AppHeader";
import { ToolbarActionsProvider } from "@/providers/ToolbarLayoutProvider";
import { AppRail } from "./AppRail";
import { AppReader } from "./AppReader";
import { AppModals } from "./AppModals";
import NoteModal from "./NoteModal";
import { REQUIRED_END_PHRASE, REQUIRED_RESET_PHRASE } from "./constants";
import { adaptiveBlankDefaultScale, adaptivePdfDefaultScale } from "@/lib/defaultScale";
import {
  clearPageDrawings,
  clearAllDrawings,
  getAllDrawings,
  getDb,
  addRecentFile,
  markFileCompleted,
  getRecentFiles,
  getNote,
  getSetting,
  setSetting,
  setSettings,
  saveDb,
  updateRecentFileProjectPath,
  updateRecentFileCanvasBg,
  resetDocumentProgress,
  runInTransaction,
  cleanupFileData,
} from "@/db";
import { sessions, drawings, recentFiles, notes } from "@/db/schema";
import { newGroupId, registerClearGroup } from "@/lib/clearHistory";
import { eq, and } from "drizzle-orm";

// ✅ Global guard so notifyRendererReady is called exactly once per app lifetime,
// even under React StrictMode double-mount.
let __MARGYN_READY_NOTIFIED = false;

type PendingExternalFile = { type: "pdf" | "margyn"; path: string };

/** True only when a saved Page Notes HTML document contains visible text. */
function hasMeaningfulPageNote(content: string | null | undefined): boolean {
  if (!content) return false;
  const visibleText = content
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;|&#xA0;/gi, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim();
  return visibleText.length > 0;
}

/** Decode project payload fields before mutating either database. Corrupt or
 * undecryptable content must never be silently replaced with empty arrays. */
async function decodeProjectArray(value: unknown, label: string): Promise<any[]> {
  if (value == null || value === "") return [];
  const decoded = typeof value === "string" ? await decryptData(value) : value;
  if (!Array.isArray(decoded)) throw new Error(`The ${label} data in this project is invalid or could not be decrypted. No ${label} data was imported.`);
  return decoded;
}

async function decodeProjectAi(value: unknown): Promise<any | null> {
  if (value == null || value === "") return null;
  const decoded = typeof value === "string" ? await decryptData(value) : value;
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
    throw new Error("The saved AI data in this project is invalid or could not be decrypted.");
  }
  return decoded;
}

export function AppContent() {
  const {
    isActive,
    lastFocusPage,
    startPage,
    startSession,
    endSession,
    currentPage,
    syncSessionWithFile,
    isSessionSyncing,
    timerEndsAt,
    startTimer,
    stopTimer,
    activeSessionFilePath,
    setCurrentPage,
  } = useSession();

  const toolCtx = useTool();
  const { tool, setTool, size, setSize, textSize, setTextStyle } = toolCtx;
  // latest tool settings (kept when focus moves between split panes)
  const toolRef = useRef({
    tool: toolCtx.tool,
    color: toolCtx.color,
    size: toolCtx.size,
    customColor: toolCtx.customColor,
    textSize: toolCtx.textSize,
    textBold: toolCtx.textBold,
    textItalic: toolCtx.textItalic,
    textUnderline: toolCtx.textUnderline,
  });
  toolRef.current = {
    tool: toolCtx.tool,
    color: toolCtx.color,
    size: toolCtx.size,
    customColor: toolCtx.customColor,
    textSize: toolCtx.textSize,
    textBold: toolCtx.textBold,
    textItalic: toolCtx.textItalic,
    textUnderline: toolCtx.textUnderline,
  };
  const { setShortcutsEnabled } = useShortcuts();

  const [view, setView] = useState<
    "home" | "reader" | "library" | "history" | "chat" | "settings"
  >("home");

  // Settings → deep-link into AI study assistant Providers tab
  useEffect(() => {
    const onOpenProviders = () => {
      setView("reader");
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent("margyn-toggle-ai", { detail: { open: true, tab: "providers" } }));
      }, 80);
    };
    window.addEventListener("margyn-open-ai-providers", onOpenProviders);
    return () => window.removeEventListener("margyn-open-ai-providers", onOpenProviders);
  }, []);

  const [openTabs, setOpenTabs] = useState<OpenTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);

  const [pdfData, setPdfData] = useState<Uint8Array | null>(null);
  const [activeFileName, setActiveFileName] = useState<string>("");
  const [activeFilePath, setActiveFilePath] = useState<string>("");
  const [activeProjectPath, setActiveProjectPath] = useState<string | null>(
    null,
  );
  const [totalPages, setTotalPages] = useState(0);
  const [isCurrentPdfCompleted, setIsCurrentPdfCompleted] = useState(false);

  const [activeScale, setActiveScale] = useState(() => adaptivePdfDefaultScale(1.3));
  const [activeCanvasBg, setActiveCanvasBg] = useState("#ffffff");
  const [hasText, setHasText] = useState(true);
  const [hasPageNote, setHasPageNote] = useState(false);
  const [pageNoteRefreshKey, setPageNoteRefreshKey] = useState(0);

  const [isMarginOpen, setIsMarginOpen] = useState(false);
  const [isAppReady, setIsAppReady] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [showEndModal, setShowEndModal] = useState(false);
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [showBackwardErrorModal, setShowBackwardErrorModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);

  const [showNewDocumentModal, setShowNewDocumentModal] = useState(false);

  const [showResetProgressModal, setShowResetProgressModal] = useState(false);
  const [showClearAllModal, setShowClearAllModal] = useState(false);
  const [resetProgressText, setResetProgressText] = useState("");
  const [resetProgressError, setResetProgressError] = useState(false);
  const resetProgressInputRef = useRef<HTMLInputElement>(null);

  const [showNoteModal, setShowNoteModal] = useState(false);

  const [exportingType, setExportingType] = useState<"pdf" | "margyn" | null>(
    null,
  );

  const [showTimerModal, setShowTimerModal] = useState(false);
  const [timerInput, setTimerInput] = useState("25");

  const [endText, setEndText] = useState("");
  const [endError, setEndError] = useState(false);
  const endInputRef = useRef<HTMLInputElement>(null);
  const [showCongratsModal, setShowCongratsModal] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error" | "warning";
  } | null>(null);

  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

  const isClosingRef = useRef(false);
  const isInitRef = useRef(false);
  const scaleTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const prevActiveTabId = useRef<string | null>(null);

  // ✅ External-file pipeline refs
  const initCompleteRef = useRef(false);
  const pendingExternalFilesRef = useRef<PendingExternalFile[]>([]);
  const loadingPdfPathsRef = useRef<Set<string>>(new Set());

  const stateRef = useRef({
    loadProjectFromPath: async (path: string) => {},
    loadPdfFile: async (
      data: any,
      name: string,
      path: string,
      comp: any,
      proj: any,
    ) => {},
    activeTabId: null as string | null,
    openTabs: [] as OpenTab[],
    activeFilePath: "",
  });

  const activeTab = openTabs.find((t) => t.id === activeTabId);

  // Read the active page's Page Notes record (not canvas Text-tool objects).
  // The cancellation guard prevents a slower previous-tab query from
  // overwriting the indicator after the user switches pages or documents.
  useEffect(() => {
    let cancelled = false;
    if (!activeFilePath || activeTab?.isInfinite || currentPage < 1) {
      setHasPageNote(false);
      return () => {
        cancelled = true;
      };
    }

    setHasPageNote(false);
    getNote(activeFilePath, currentPage).then((content) => {
      if (!cancelled) setHasPageNote(hasMeaningfulPageNote(content));
    });

    return () => {
      cancelled = true;
    };
  }, [activeFilePath, activeTab?.isInfinite, currentPage, pageNoteRefreshKey]);

  // ============================================================
  // SPLIT VIEW (2-3 documents side by side, VS Code style)
  // ============================================================
  const [split, setSplit] = useState<{ ids: string[]; sizes: number[] }>({
    ids: [],
    sizes: [],
  });
  const splitRef = useRef(split);
  splitRef.current = split;
  const prevSplitActive = useRef<string | null>(null);
  const prevInkTab = useRef<string | null>(null);
  /** last page seen for each document (filePath) - lets panes swap focus without flicker */
  const pageMapRef = useRef<Map<string, number>>(new Map());
  /** Per-tab page memory (survives when filePath map is raced by session sync). */
  const pageByTabRef = useRef<Map<string, number>>(new Map());
  const sessionRef = useRef({ isActive, setCurrentPage });
  sessionRef.current = { isActive, setCurrentPage };
  const paneScaleTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );
  const equalSizes = (n: number) => Array.from({ length: n }, () => 1 / n);

  /** Single entry point for "focus this tab / pane". */
  const selectTab = useCallback((id: string) => {
    const st = stateRef.current;
    if (id === st.activeTabId) return;
    const sp = splitRef.current;
    if (sp.ids.length && !sp.ids.includes(id)) {
      // opening a tab that is not in the split replaces the focused pane
      const anchor =
        st.activeTabId && sp.ids.includes(st.activeTabId)
          ? st.activeTabId
          : sp.ids[0];
      setSplit({
        ids: sp.ids.map((x) => (x === anchor ? id : x)),
        sizes: sp.sizes,
      });
    }
    const tab = st.openTabs.find((t) => t.id === id);
    // Restore the page this tab was on (per-tab memory, file map, then tab snapshot).
    // Always apply it here so a later async session sync cannot leave us on page 1.
    const fromTab = tab ? pageByTabRef.current.get(tab.id) : undefined;
    const fromMap = tab ? pageMapRef.current.get(tab.filePath) : undefined;
    const target =
      (typeof fromTab === "number" && fromTab >= 1
        ? fromTab
        : undefined) ??
      (typeof fromMap === "number" && fromMap >= 1
        ? fromMap
        : undefined) ??
      (typeof tab?.currentPage === "number" && tab.currentPage >= 1
        ? tab.currentPage
        : undefined);
    if (target != null) sessionRef.current.setCurrentPage(target);
    setActiveTabId(id);
  }, []);

  const handleSplitTab = useCallback(
    (tabId: string, side: "left" | "right") => {
      const st = stateRef.current;
      const tabs = st.openTabs;
      const active = st.activeTabId;
      const cur = splitRef.current.ids;
      const L = cur.length > 1 ? cur : active ? [active] : [];
      if (!L.length || tabs.length < 2) return;
      const anchor = active && L.includes(active) ? active : L[0];
      let target = tabId;
      if (target === anchor) {
        // splitting the focused tab with itself: pair it with a neighbour tab
        const idx = tabs.findIndex((t) => t.id === anchor);
        const cand = [
          ...tabs.slice(idx + 1),
          ...tabs.slice(0, idx).reverse(),
        ].find((t) => !L.includes(t.id));
        if (!cand) return;
        target = cand.id;
      }
      const base = L.filter((x) => x !== target);
      const ai = base.indexOf(anchor);
      base.splice(side === "right" ? ai + 1 : ai, 0, target);
      while (base.length > 3) {
        const ti = base.indexOf(target);
        let drop = -1;
        let best = -1;
        base.forEach((id, i) => {
          if (id === target || id === anchor) return;
          const d = Math.abs(i - ti);
          if (d > best) {
            best = d;
            drop = i;
          }
        });
        base.splice(drop, 1);
      }
      setSplit({ ids: base, sizes: equalSizes(base.length) });
      selectTab(target);
    },
    [selectTab],
  );

  const handleRemoveFromSplit = useCallback(
    (tabId: string) => {
      const sp = splitRef.current;
      const ids = sp.ids.filter((x) => x !== tabId);
      if (ids.length < 2) {
        setSplit({ ids: [], sizes: [] });
        if (ids.length === 1 && stateRef.current.activeTabId !== ids[0])
          selectTab(ids[0]);
        return;
      }
      setSplit({ ids, sizes: equalSizes(ids.length) });
      if (stateRef.current.activeTabId === tabId) selectTab(ids[0]);
    },
    [selectTab],
  );

  const handleExitSplit = useCallback(() => {
    setSplit({ ids: [], sizes: [] });
  }, []);

  const handleResetSplitSizes = useCallback(() => {
    setSplit((p) => ({ ids: p.ids, sizes: equalSizes(p.ids.length) }));
  }, []);

  const handleSplitSizesChange = useCallback((sizes: number[]) => {
    setSplit((p) => ({ ids: p.ids, sizes }));
  }, []);

  /** Ctrl+Tab & co: cycle between the split panes (or all tabs without a split). */
  const cycleTab = useCallback(
    (dir: 1 | -1) => {
      const st = stateRef.current;
      const ids =
        splitRef.current.ids.length > 1
          ? splitRef.current.ids
          : st.openTabs.map((t) => t.id);
      if (ids.length < 2) return;
      const i = ids.indexOf(st.activeTabId || "");
      if (i === -1) return;
      selectTab(ids[(i + dir + ids.length) % ids.length]);
    },
    [selectTab],
  );

  // keep the split consistent with the open tabs / focused tab
  useEffect(() => {
    const st = splitRef.current;
    if (!st.ids.length) {
      prevSplitActive.current = activeTabId;
      return;
    }
    let ids = st.ids.filter((id) => openTabs.some((t) => t.id === id));
    if (ids.length >= 2 && activeTabId && !ids.includes(activeTabId)) {
      const prev = prevSplitActive.current;
      const anchor = prev && ids.includes(prev) ? prev : ids[0];
      ids = ids.map((x) => (x === anchor ? activeTabId : x));
    }
    prevSplitActive.current = activeTabId;
    if (ids.length < 2) {
      setSplit({ ids: [], sizes: [] });
      return;
    }
    const same =
      ids.length === st.ids.length && ids.every((x, i) => x === st.ids[i]);
    if (!same)
      setSplit({
        ids,
        sizes: ids.length === st.ids.length ? st.sizes : equalSizes(ids.length),
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTabs, activeTabId]);

  // remember the page of the focused document (in-memory + on the tab object)
  useEffect(() => {
    if (!activeTab || isSessionSyncing) return;
    if (currentPage < 1) return;
    pageMapRef.current.set(activeTab.filePath, currentPage);
    pageByTabRef.current.set(activeTab.id, currentPage);
    setOpenTabs((prev) => {
      const t = prev.find((x) => x.id === activeTab.id);
      if (!t || t.currentPage === currentPage) return prev;
      return prev.map((x) =>
        x.id === activeTab.id ? { ...x, currentPage } : x,
      );
    });
  }, [currentPage, activeTab?.filePath, activeTab?.id, isSessionSyncing]); // eslint-disable-line react-hooks/exhaustive-deps

  // persist the split layout
  useEffect(() => {
    if (!isAppReady) return;
    setSetting("splitState", JSON.stringify(split)).catch(() => {});
  }, [split, isAppReady]);

  // ── per-pane callbacks (a pane is not necessarily the focused tab) ──
  const handlePaneScaleChange = useCallback(
    (tabId: string, filePath: string, s: number) => {
      if (tabId === stateRef.current.activeTabId) setActiveScale(s);
      setOpenTabs((prev) =>
        prev.map((t) => (t.id === tabId && t.scale !== s ? { ...t, scale: s } : t)),
      );
      const m = paneScaleTimers.current;
      const old = m.get(filePath);
      if (old) clearTimeout(old);
      m.set(
        filePath,
        setTimeout(async () => {
          m.delete(filePath);
          try {
            const db = await getDb();
            await db
              .update(recentFiles)
              .set({ scale: s })
              .where(eq(recentFiles.filePath, filePath));
            await saveDb();
          } catch (e) {}
        }, 500),
      );
    },
    [],
  );

  const handlePaneCanvasBgChange = useCallback(
    (tabId: string, filePath: string, color: string) => {
      const t = stateRef.current.openTabs.find((x) => x.id === tabId);
      if (!t || t.canvasBg === color) return;
      if (tabId === stateRef.current.activeTabId) setActiveCanvasBg(color);
      setOpenTabs((prev) =>
        prev.map((x) => (x.id === tabId ? { ...x, canvasBg: color } : x)),
      );
      updateRecentFileCanvasBg(filePath, color);
    },
    [],
  );

  const handlePaneDocumentLoad = useCallback((tabId: string, pages: number) => {
    if (tabId === stateRef.current.activeTabId) setTotalPages(pages);
    setOpenTabs((prev) =>
      prev.map((t) =>
        t.id === tabId && t.totalPages !== pages ? { ...t, totalPages: pages } : t,
      ),
    );
  }, []);

  const handlePaneBlankPageAdded = useCallback((tabId: string, total: number) => {
    if (tabId === stateRef.current.activeTabId) setTotalPages(total);
    setOpenTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, totalPages: total } : t)),
    );
  }, []);

  const getSavedPage = useCallback(
    (filePath: string) => pageMapRef.current.get(filePath),
    [],
  );

  const resetActiveTabState = useCallback(() => {
    setActiveTabId(null);
    setPdfData(null);
    setActiveFileName("");
    setActiveFilePath("");
    setActiveProjectPath(null);
    setTotalPages(0);
    setIsCurrentPdfCompleted(false);
    setIsDirty(false);
    setActiveScale(1.3);
    setActiveCanvasBg("#ffffff");
    setHasText(true);
    setSetting("activeFilePath", "");
    window.electronAPI?.clearActivePdf();
  }, []);

  useEffect(() => {
    if (!isAppReady) return;
    if (activeTabId !== prevActiveTabId.current) {
      const tab = openTabs.find((t) => t.id === activeTabId);
      const sp = splitRef.current.ids;
      const prevId = prevActiveTabId.current;
      // moving focus between split panes keeps the current tool/colour/size
      const keepTools =
        sp.length > 1 &&
        !!activeTabId &&
        !!prevId &&
        sp.includes(activeTabId) &&
        sp.includes(prevId);
      window.dispatchEvent(
        new CustomEvent("margyn-tab-switched", {
          detail: {
            tabId: activeTabId,
            toolState: keepTools ? { ...toolRef.current } : tab?.toolState,
          },
        }),
      );
      prevActiveTabId.current = activeTabId;
    }
  }, [activeTabId, openTabs, isAppReady]);

  useEffect(() => {
    const handleToolStateChange = (
      e: CustomEvent<{ tabId: string; toolState: any }>,
    ) => {
      const { tabId, toolState } = e.detail;
      setOpenTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, toolState } : t)),
      );
    };
    window.addEventListener(
      "margyn-tool-state-changed",
      handleToolStateChange as EventListener,
    );
    return () =>
      window.removeEventListener(
        "margyn-tool-state-changed",
        handleToolStateChange as EventListener,
      );
  }, []);

  useEffect(() => {
    setShortcutsEnabled(view === "reader");
  }, [view, setShortcutsEnabled]);

  useEffect(() => {
    const prev = prevInkTab.current;
    prevInkTab.current = activeTabId;
    const ids = splitRef.current.ids;
    // focus moved between split panes: keep ink selection / active canvas
    if (
      ids.length > 1 &&
      prev &&
      activeTabId &&
      ids.includes(prev) &&
      ids.includes(activeTabId)
    )
      return;
    window.dispatchEvent(new Event("margyn-clear-active-ink"));
  }, [activeTabId]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showCloseModal) handleModalCancel();
        else if (showEndModal) setShowEndModal(false);
        else if (showBackwardErrorModal) setShowBackwardErrorModal(false);
        else if (showCongratsModal) setShowCongratsModal(false);
        else if (showTimerModal) setShowTimerModal(false);
        else if (showExportModal) setShowExportModal(false);
        else if (showNoteModal) setShowNoteModal(false);
        else if (showResetProgressModal) setShowResetProgressModal(false);
        else if (showClearAllModal) setShowClearAllModal(false);
        else if (showNewDocumentModal) setShowNewDocumentModal(false);
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [
    showCloseModal,
    showEndModal,
    showBackwardErrorModal,
    showCongratsModal,
    showTimerModal,
    showExportModal,
    showNoteModal,
    showResetProgressModal,
    showClearAllModal,
    showNewDocumentModal,
  ]);

  const handleScaleChange = useCallback(
    (newScale: number) => {
      setActiveScale(newScale);
      if (activeTabId) {
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.id === activeTabId ? { ...t, scale: newScale } : t,
          ),
        );
      }

      if (scaleTimeoutRef.current) clearTimeout(scaleTimeoutRef.current);
      scaleTimeoutRef.current = setTimeout(async () => {
        if (activeFilePath) {
          try {
            const db = await getDb();
            await db
              .update(recentFiles)
              .set({ scale: newScale })
              .where(eq(recentFiles.filePath, activeFilePath));
            await saveDb();
          } catch (e) {}
        }
      }, 500);
    },
    [activeTabId, activeFilePath],
  );

  const handleCanvasBgChange = useCallback(
    (newColor: string) => {
      if (newColor === activeCanvasBg) return;
      setActiveCanvasBg(newColor);
      if (activeTabId) {
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.id === activeTabId ? { ...t, canvasBg: newColor } : t,
          ),
        );
      }
      if (activeFilePath) {
        updateRecentFileCanvasBg(activeFilePath, newColor);
      }
    },
    [activeTabId, activeFilePath, activeCanvasBg],
  );

  useEffect(() => {
    // use the focused TAB's path (activeFilePath lags one render behind)
    const savePath = activeTab?.filePath;
    if (!savePath || currentPage < 1) return;
    const saveLastPage = async () => {
      try {
        const db = await getDb();
        await db
          .update(recentFiles)
          .set({ lastPage: currentPage })
          .where(eq(recentFiles.filePath, savePath));
        await saveDb();
      } catch (e) {}
    };
    saveLastPage();
  }, [currentPage, activeTab?.filePath]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const tab = openTabs.find((t) => t.id === activeTabId);
    if (tab) {
      setPdfData(tab.pdfData);
      setActiveFileName(tab.name);
      setActiveFilePath(tab.filePath);
      setActiveProjectPath(tab.projectPath);
      setTotalPages(tab.totalPages);
      setIsCurrentPdfCompleted(tab.isCompleted);
      setIsDirty(tab.isDirty);
      setActiveScale(tab.scale || 1.3);
      setActiveCanvasBg(tab.canvasBg || "#ffffff");
    } else if (!activeTabId) {
      setPdfData(null);
      setActiveFileName("");
      setActiveFilePath("");
      setActiveProjectPath(null);
      setTotalPages(0);
      setIsCurrentPdfCompleted(false);
      setIsDirty(false);
      setActiveScale(1.3);
      setActiveCanvasBg("#ffffff");
      setHasText(true);
    }
  }, [activeTabId, openTabs]);

  useEffect(() => {
    const tab = openTabs.find((t) => t.id === activeTabId);
    if (tab && (tab.isBlank || tab.isInfinite)) {
      setHasText(true);
    }
  }, [activeTabId, openTabs]);

  // After session sync (async), re-apply the in-memory page for this file so a
  // stale DB lastPage=1 does not wipe the page the user was actually on.
    // After the session layer finishes loading (and may reset the page during
  // sync), re-apply the page this tab was on. Capture preferred BEFORE await:
  // during sync, setCurrentPage(1) from DB can race the pageMap persist effect
  // and poison the map — never prefer the post-sync map over the pre-sync value.
  useEffect(() => {
    if (!activeFilePath) {
      syncSessionWithFile(activeFilePath);
      return;
    }
    let cancelled = false;
    const path = activeFilePath;
    const tabSnap = stateRef.current.openTabs.find((t) => t.filePath === path);
    // Prefer tab.id memory, then filePath map, then tab snapshot.
    const preferred =
      (tabSnap ? pageByTabRef.current.get(tabSnap.id) : undefined) ??
      pageMapRef.current.get(path) ??
      (typeof tabSnap?.currentPage === "number" && tabSnap.currentPage >= 1
        ? tabSnap.currentPage
        : undefined);
    (async () => {
      await syncSessionWithFile(path);
      if (cancelled) return;
      if (typeof preferred === "number" && preferred >= 1) {
        sessionRef.current.setCurrentPage(preferred);
        pageMapRef.current.set(path, preferred);
        if (tabSnap) pageByTabRef.current.set(tabSnap.id, preferred);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeFilePath, syncSessionWithFile]);

  const prevIsActive = useRef(isActive);
  useEffect(() => {
    if (prevIsActive.current !== isActive) {
      const curTab = stateRef.current.openTabs.find((x) => x.id === activeTabId);
      // Infinite canvases autosave every stroke: they never have "unsaved" state.
      if (curTab?.isInfinite) {
        prevIsActive.current = isActive;
        return;
      }
      setIsDirty(true);
      if (activeTabId) {
        setOpenTabs((prev) =>
          prev.map((t) => (t.id === activeTabId ? { ...t, isDirty: true } : t)),
        );
      }
      prevIsActive.current = isActive;
    }
  }, [isActive, activeTabId]);

  useEffect(() => {
    if (!isAppReady) return;
    const saveTabsToDb = async () => {
      const tabsData = openTabs.map((t) => ({
        id: t.id,
        name: t.name,
        filePath: t.filePath,
        projectPath: t.projectPath,
        totalPages: t.totalPages,
        currentPage: t.currentPage,
        isCompleted: t.isCompleted,
        scale: t.scale,
        canvasBg: t.canvasBg,
        isBlank: t.isBlank,
        isInfinite: t.isInfinite,
        toolState: t.toolState,
      }));
      await setSettings({
        openTabsState: JSON.stringify(tabsData),
        activeTabId: activeTabId || "",
      });
    };
    void saveTabsToDb().catch((error) => {
      console.error("Failed to persist open tab state:", error);
      window.dispatchEvent(new CustomEvent("margyn-save-error", {
        detail: "Your open tabs could not be saved. Please try again.",
      }));
    });
  }, [openTabs, activeTabId, isAppReady]);

  const showToast = (message: string, type: "success" | "error" | "warning") => {
    setToast({ message, type });
    if (type === "error") {
    }
    setTimeout(() => setToast(null), 3000);
  };

  useEffect(() => {
    const handleSaveError = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      showToast(detail || "Failed to save drawing.", "error");
    };
    window.addEventListener("margyn-save-error", handleSaveError);
    return () =>
      window.removeEventListener("margyn-save-error", handleSaveError);
  }, []);

  useEffect(() => {
    const handleNoText = () => {
      showToast(
        "No text found to highlight in this area. Please draw over PDF text.",
        "error",
      );
    };
    window.addEventListener("margyn-no-text", handleNoText);
    return () => window.removeEventListener("margyn-no-text", handleNoText);
  }, []);

  const loadPdfFile = async (
    uint8Data: Uint8Array,
    name: string,
    path: string,
    completed: number,
    projectPath: string | null = null,
  ) => {
    let finalProjectPath = projectPath;
    if (!finalProjectPath) {
      const db = await getDb();
      const fileRecord = (
        await db
          .select()
          .from(recentFiles)
          .where(eq(recentFiles.filePath, path))
      )[0];
      if (fileRecord && fileRecord.projectPath) {
        finalProjectPath = fileRecord.projectPath;
      }
    }

    if (finalProjectPath) {
      await updateRecentFileProjectPath(path, finalProjectPath);
    }
    await setSetting("activeFilePath", path);
    await window.electronAPI?.saveActivePdf(uint8Data);

    const existingTab = openTabs.find((t) => t.filePath === path);

    if (existingTab) {
      // ✅ FIX: when tab was lazy-restored (pdfData empty), resolve it from uint8Data
      const hasData =
        existingTab.pdfData && existingTab.pdfData.length > 0
          ? existingTab.pdfData
          : uint8Data;
      setActiveTabId(existingTab.id);
      setPdfData(hasData);
      if (!existingTab.pdfData || existingTab.pdfData.length === 0) {
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.id === existingTab.id ? { ...t, pdfData: uint8Data } : t,
          ),
        );
      }
      setActiveFileName(existingTab.name);
      setActiveFilePath(existingTab.filePath);

      const finalProjPath = projectPath || existingTab.projectPath;
      setActiveProjectPath(finalProjPath);

      if (finalProjPath && finalProjPath !== existingTab.projectPath) {
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.id === existingTab.id ? { ...t, projectPath: finalProjPath } : t,
          ),
        );
      }

      setTotalPages(existingTab.totalPages);
      setIsCurrentPdfCompleted(existingTab.isCompleted);
      setIsDirty(existingTab.isDirty);
      setActiveScale(existingTab.scale || adaptivePdfDefaultScale(1.3));
      setActiveCanvasBg(existingTab.canvasBg || "#ffffff");
      setView("reader");
      return;
    }

    const db = await getDb();
    const fileRecord = (
      await db.select().from(recentFiles).where(eq(recentFiles.filePath, path))
    )[0];
    const initialScale = fileRecord?.scale || adaptivePdfDefaultScale(1.3);
    const initialCanvasBg = fileRecord?.canvasBg || "#ffffff";

    const initialDrawings = await db
      .select()
      .from(drawings)
      .where(eq(drawings.filePath, path));
    const initialRecent = (
      await db.select().from(recentFiles).where(eq(recentFiles.filePath, path))
    )[0];
    const initialSessions = await db
      .select()
      .from(sessions)
      .where(eq(sessions.filePath, path));
    const snapshot = {
      drawings: initialDrawings,
      recentFile: initialRecent,
      sessions: initialSessions,
    };

    const newTabId =
      Date.now().toString() + Math.random().toString(36).substring(2, 5);
    const newTab: OpenTab = {
      id: newTabId,
      name,
      filePath: path,
      pdfData: uint8Data,
      projectPath: finalProjectPath,
      isDirty: false,
      totalPages: 0,
      currentPage: 1,
      isCompleted: completed === 1,
      scale: initialScale,
      canvasBg: initialCanvasBg,
      isBlank: false,
      snapshot,
    };

    setOpenTabs((prev) => [...prev, newTab]);

    setActiveTabId(newTabId);
    setPdfData(uint8Data);
    setActiveFileName(name);
    setActiveFilePath(path);
    setActiveProjectPath(finalProjectPath);
    setTotalPages(0);
    setIsCurrentPdfCompleted(completed === 1);
    setIsDirty(false);
    setActiveScale(initialScale);
    setActiveCanvasBg(initialCanvasBg);
    setView("reader");
  };

  const handleCreateBlankDocument = useCallback(
    (mode: "page" | "infinite" = "page") => {
      const newTabId =
        Date.now().toString() + Math.random().toString(36).substring(2, 5);
      const prefix = mode === "infinite" ? "infinite" : "blank";
      const newPath = `${prefix}-${newTabId}`;

      const newTab: OpenTab = {
        id: newTabId,
        name: mode === "infinite" ? "Untitled Canvas" : "Untitled Blank",
        filePath: newPath,
        pdfData: new Uint8Array(),
        projectPath: null,
        isDirty: false,
        totalPages: 1,
        currentPage: 1,
        isCompleted: false,
        scale: mode === "infinite" ? 1 : adaptiveBlankDefaultScale(1),
        canvasBg: "#ffffff",
        isBlank: true,
        isInfinite: mode === "infinite",
        snapshot: { drawings: [], recentFile: null, sessions: [] },
      };

      setOpenTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTabId);
      setPdfData(new Uint8Array());
      setActiveFileName(newTab.name);
      setActiveFilePath(newPath);
      setActiveProjectPath(null);
      setTotalPages(1);
      setIsCurrentPdfCompleted(false);
      setIsDirty(false);
      setActiveScale(newTab.scale);
      setActiveScale(1);
      setActiveCanvasBg("#ffffff");
      setView("reader");
      showToast(
        mode === "infinite"
          ? "Infinite canvas created!"
          : "Blank document created!",
        "success",
      );
    },
    [],
  );

  stateRef.current = {
    loadProjectFromPath: async (path: string) => {},
    loadPdfFile,
    activeTabId,
    openTabs,
    activeFilePath,
  };

  const handleOpenPdf = useCallback(async () => {
    if (window.electronAPI) {
      try {
        const results = await window.electronAPI.openPdf();
        if (results && results.length > 0) {
          let openedAny = false;
          for (const result of results) {
            if (result && result.data) {
              const record = await addRecentFile(
                result.name,
                result.libraryPath,
              );
              if (record) {
                await stateRef.current.loadPdfFile(
                  new Uint8Array(result.data),
                  record.name,
                  record.filePath,
                  record.completed || 0,
                  null,
                );
                openedAny = true;
              }
            }
          }
        }
      } catch (e) {}
    }
  }, []);

  const handleDropPdf = useCallback(async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      showToast("Only PDF files are supported.", "error");
      return;
    }

    if (!window.electronAPI) return;
    try {
      const filePath = window.electronAPI.getPathForFile?.(file);
      if (!filePath) {
        showToast("Could not resolve file path.", "error");
        return;
      }

      const result = await window.electronAPI.readPdfPath(filePath);
      if (result && result.data) {
        const record = await addRecentFile(result.name, result.libraryPath);
        if (record) {
          await stateRef.current.loadPdfFile(
            new Uint8Array(result.data),
            record.name,
            record.filePath,
            record.completed || 0,
            null,
          );
        }
      } else {
        showToast("Failed to open dropped PDF.", "error");
      }
    } catch (e) {
      showToast("Failed to open dropped PDF.", "error");
    }
  }, []);

  const handleSelectLibraryFile = useCallback(async (filePath: string) => {
    if (window.electronAPI) {
      try {
        const data = await window.electronAPI.loadLibraryFile(filePath);
        if (data) {
          const db = await getDb();
          const record = (
            await db
              .select()
              .from(recentFiles)
              .where(eq(recentFiles.filePath, filePath))
          )[0];

          let finalName = record?.name;
          if (!finalName) {
            const baseName = filePath.split(/[/\\]/).pop() || "";
            finalName =
              baseName.split("-").slice(1).join("-") || "Untitled Document";
          }

          await stateRef.current.loadPdfFile(
            new Uint8Array(data),
            finalName,
            filePath,
            record?.completed || 0,
            record?.projectPath || null,
          );
        } else {
          const db = await getDb();
          const record = (
            await db
              .select()
              .from(recentFiles)
              .where(eq(recentFiles.filePath, filePath))
          )[0];

          if (record && record.projectPath) {
            await stateRef.current.loadProjectFromPath(record.projectPath);
          } else {
            showToast(
              "File not found. It might have been moved or deleted.",
              "error",
            );
          }
        }
      } catch (e) {
        showToast("Failed to open file.", "error");
      }
    }
  }, []);

  /** Navigate from a saved AI result to the exact document/page that owns it.
   * PdfViewer receives the request so backwards navigation can reuse the same
   * anti-focus-break confirmation used by the reader controls. */
  const navigateToAiResultLocation = useCallback(async (targetFilePath: string | null, targetPage: number): Promise<boolean> => {
    const destination = targetFilePath || stateRef.current.activeFilePath;
    if (!destination) return false;
    if (destination !== stateRef.current.activeFilePath) {
      if (!window.electronAPI) return false;
      await handleSelectLibraryFile(destination);
    }

    // Do not dispatch the page request until the destination PDF's own viewer
    // has finished loading it. This avoids applying a saved page number to the
    // previous document while the new tab is still being restored.
    const ready = await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.removeEventListener("margyn-pdf-viewer-ready", onReady as EventListener);
        window.clearTimeout(timeout);
        resolve(ok);
      };
      const onReady = (event: Event) => {
        const detail = (event as CustomEvent<{ filePath?: string }>).detail;
        if (detail?.filePath === destination) finish(true);
      };
      const timeout = window.setTimeout(() => finish(false), 12000);
      window.addEventListener("margyn-pdf-viewer-ready", onReady as EventListener);
      if (getPdfDoc(destination)) finish(true);
    });
    if (!ready) return false;

    const page = Math.max(1, Math.floor(Number(targetPage) || 1));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return new Promise<boolean>((resolve) => {
      let attempts = 0;
      const dispatch = () => {
        const detail: { filePath: string; page: number; handled: boolean; resolve: (ok: boolean) => void } = {
          filePath: destination,
          page,
          handled: false,
          resolve,
        };
        window.dispatchEvent(new CustomEvent("margyn-ai-navigate-page", { detail }));
        // A tab/pane focus change can settle a frame after its PDF is ready.
        // Retry briefly, but never open the result unless a matching viewer
        // explicitly acknowledges the page-navigation request.
        if (!detail.handled) {
          attempts += 1;
          if (attempts < 12) requestAnimationFrame(dispatch);
          else resolve(false);
        }
      };
      dispatch();
    });
  }, [handleSelectLibraryFile]);

  const handleCloseTab = useCallback(
    (e: React.MouseEvent, tabId: string) => {
      e.stopPropagation();
      const tabToClose = openTabs.find((t) => t.id === tabId);
      if (!tabToClose) return;

      if (tabToClose.isInfinite) {
        setOpenTabs((prev) => {
          const remaining = prev.filter((t) => t.id !== tabId);
          if (remaining.length > 0) {
            if (tabId === stateRef.current.activeTabId) {
              setActiveTabId(remaining[remaining.length - 1].id);
            }
          } else {
            resetActiveTabState();
          }
          return remaining;
        });

        cleanupFileData(tabToClose.filePath).catch((e) => {
          console.error("Failed to cleanup infinite tab data:", e);
        });
        return;
      }

      const doClose = async () => {
        const tab = stateRef.current.openTabs.find((t) => t.id === tabId);
        setOpenTabs((prev) => {
          const remaining = prev.filter((t) => t.id !== tabId);
          if (remaining.length > 0) {
            if (tabId === stateRef.current.activeTabId) {
              setActiveTabId(remaining[remaining.length - 1].id);
            }
          } else {
            resetActiveTabState();
          }
          return remaining;
        });

        if (tab && (tab.isBlank || tab.isInfinite)) {
          try {
            await cleanupFileData(tab.filePath);
          } catch (e) {
            console.error("Failed to cleanup tab data:", e);
          }
        }
      };
      if (tabToClose.isDirty) {
        if (tabId !== activeTabId) {
          setActiveTabId(tabId);
          setView("reader");
        }
        setPendingAction(() => doClose);
        setShowCloseModal(true);
        return;
      }

      doClose();
    },
    [openTabs, activeTabId, resetActiveTabState],
  );

  const handleCloseMultipleTabs = useCallback(
    (tabIdsToClose: string[]) => {
      if (tabIdsToClose.length === 0) return;

      const tabsToClose = stateRef.current.openTabs.filter((t) =>
        tabIdsToClose.includes(t.id),
      );
      const dirtyTabs = tabsToClose.filter((t) => t.isDirty && !t.isInfinite);
      const cleanTabIds = tabsToClose
        .filter((t) => !t.isDirty || t.isInfinite)
        .map((t) => t.id);

      if (cleanTabIds.length > 0) {
        const tabsToCleanup = stateRef.current.openTabs.filter(
          (t) => cleanTabIds.includes(t.id) && (t.isBlank || t.isInfinite),
        );
        setOpenTabs((prev) => {
          const remaining = prev.filter((t) => !cleanTabIds.includes(t.id));
          if (
            stateRef.current.activeTabId &&
            cleanTabIds.includes(stateRef.current.activeTabId)
          ) {
            if (remaining.length > 0) {
              setActiveTabId(remaining[remaining.length - 1].id);
            } else {
              resetActiveTabState();
            }
          }
          return remaining;
        });

        Promise.all(
          tabsToCleanup.map((t) => cleanupFileData(t.filePath).catch(() => {})),
        );
      }

      if (dirtyTabs.length > 0) {
        const processNextDirtyTab = (remainingDirty: OpenTab[]) => {
          if (remainingDirty.length === 0) return;

          const currentTabToProcess = remainingDirty[0];
          setActiveTabId(currentTabToProcess.id);
          setView("reader");

          setPendingAction(() => () => {
            setOpenTabs((prev) => {
              const remaining = prev.filter(
                (t) => t.id !== currentTabToProcess.id,
              );
              if (
                remaining.length > 0 &&
                stateRef.current.activeTabId === currentTabToProcess.id
              ) {
                setActiveTabId(remaining[remaining.length - 1].id);
              } else if (remaining.length === 0) {
                resetActiveTabState();
              }
              return remaining;
            });

            const newRemaining = remainingDirty.slice(1);
            processNextDirtyTab(newRemaining);
          });

          setShowCloseModal(true);
        };
        processNextDirtyTab(dirtyTabs);
      }
    },
    [resetActiveTabState],
  );

  useShortcut("closePdf", () => {
    if (stateRef.current.activeTabId) {
      handleCloseTab(
        { stopPropagation: () => {} } as React.MouseEvent,
        stateRef.current.activeTabId,
      );
    }
  });

  useShortcut("switchTab", () => cycleTab(1));

  useShortcut("nextTab", () => cycleTab(1));

  useShortcut("prevTab", () => cycleTab(-1));

  const handleReorderTabs = useCallback(
    (draggedIndex: number, hoveredIndex: number) => {
      setOpenTabs((prev) => {
        const newTabs = [...prev];
        const [draggedTab] = newTabs.splice(draggedIndex, 1);
        newTabs.splice(hoveredIndex, 0, draggedTab);
        return newTabs;
      });
    },
    [],
  );

  const handleDeleteBlankPage = async (pageNumberToDelete: number) => {
    if (!activeFilePath || pageNumberToDelete < 1 || pageNumberToDelete > totalPages) return;
    if (totalPages <= 1) {
      showToast("Cannot delete the only page.", "error");
      return;
    }

    try {
      await flushPendingInk();
      const db = await getDb();
      await runInTransaction(async () => {
        await db
          .delete(drawings)
          .where(and(
            eq(drawings.filePath, activeFilePath),
            eq(drawings.pageNumber, pageNumberToDelete),
          ));

        const allDrawings = await db
          .select()
          .from(drawings)
          .where(eq(drawings.filePath, activeFilePath));
        const toUpdate = allDrawings
          .filter((d: any) => d.pageNumber > pageNumberToDelete)
          .sort((a: any, b: any) => b.pageNumber - a.pageNumber);
        for (const d of toUpdate) {
          await db
            .update(drawings)
            .set({ pageNumber: d.pageNumber - 1 })
            .where(eq(drawings.id, d.id));
        }

        // Page notes are page-indexed too; keep them aligned with the shifted
        // drawing layers when a blank page is removed.
        await db.delete(notes).where(and(
          eq(notes.filePath, activeFilePath),
          eq(notes.pageNumber, pageNumberToDelete),
        ));
        const allNotes = await db.select().from(notes).where(eq(notes.filePath, activeFilePath));
        const notesToUpdate = allNotes
          .filter((note: any) => note.pageNumber > pageNumberToDelete)
          .sort((a: any, b: any) => b.pageNumber - a.pageNumber);
        for (const note of notesToUpdate) {
          await db.update(notes)
            .set({ pageNumber: note.pageNumber - 1 })
            .where(eq(notes.id, note.id));
        }
      });

      const newTotal = totalPages - 1;
      if (currentPage > pageNumberToDelete) setCurrentPage(currentPage - 1);
      else if (currentPage > newTotal) setCurrentPage(newTotal);
      setTotalPages(newTotal);
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.id === activeTabId ? { ...t, totalPages: newTotal } : t,
        ),
      );

      await saveDb(true);
      window.dispatchEvent(new Event("margyn-reload-all"));
      showToast("Page deleted successfully.", "success");
    } catch (err) {
      console.error("Failed to delete page:", err);
      showToast("Failed to delete page. Please try again.", "error");
    }
  };

  const loadProjectFromPath = useCallback(async (filePath: string) => {
    if (!window.electronAPI) return;

    const existingTab = stateRef.current.openTabs.find(
      (t) => t.projectPath === filePath,
    );
    if (existingTab) {
      setActiveTabId(existingTab.id);
      setView("reader");
      showToast("Project is already open.", "success");
      return;
    }

    try {
      const result = await window.electronAPI.readProjectFromPath(filePath);
      if (!result) {
        showToast("Failed to read project file.", "error");
        return;
      }

      const { data: projectData, filePath: actualPath } = result;
      // Fully decode and validate the exported payload before changing any
      // recent-file, session, drawing, note, or AI rows. Never report a
      // successful import after quietly dropping encrypted project content.
      const [parsedSessions, parsedDrawings, parsedNotes, parsedAiData] = await Promise.all([
        decodeProjectArray(projectData.sessions, "study session"),
        decodeProjectArray(projectData.drawings, "drawing"),
        decodeProjectArray(projectData.notes, "note"),
        decodeProjectAi(projectData.ai),
      ]);
      const db = await getDb();
      const isBlankDoc = projectData.isBlank || !projectData.fileBase64;

      if (isBlankDoc) {
        const newTabId =
          Date.now().toString() + Math.random().toString(36).substring(2, 5);
        const prefix = projectData.isInfinite ? "infinite" : "blank";
        const newPath = `${prefix}-${newTabId}`;
        const displayName =
          projectData.fileName ||
          (projectData.isInfinite ? "Untitled Canvas" : "Untitled Blank");

        const newTab: OpenTab = {
          id: newTabId,
          name: displayName,
          filePath: newPath,
          pdfData: new Uint8Array(),
          projectPath: actualPath,
          isDirty: false,
          totalPages: projectData.totalPages || 1,
          currentPage: Number.isSafeInteger(projectData.lastPage) && projectData.lastPage > 0
            ? Math.min(projectData.lastPage, projectData.totalPages || 1) : 1,
          isCompleted: projectData.completed === 1,
          scale: Number.isFinite(projectData.scale) && projectData.scale > 0
            ? Math.min(projectData.scale, 10) : adaptiveBlankDefaultScale(1),
          canvasBg: typeof projectData.canvasBg === "string" && projectData.canvasBg.length <= 128 ? projectData.canvasBg : "#ffffff",
          isBlank: true,
          isInfinite: !!projectData.isInfinite,
          snapshot: { drawings: [], recentFile: null, sessions: [] },
        };

        setOpenTabs((prev) => [...prev, newTab]);
        setActiveTabId(newTabId);
        setPdfData(new Uint8Array());
        setActiveFileName(displayName);
        setActiveFilePath(newPath);
        setActiveProjectPath(actualPath);
        setTotalPages(projectData.totalPages || 1);
        setCurrentPage(Number.isSafeInteger(newTab.currentPage) ? newTab.currentPage : 1);
        setIsCurrentPdfCompleted(projectData.completed === 1);
        setIsDirty(false);
        setActiveScale(newTab.scale);
        setActiveCanvasBg(newTab.canvasBg);
        setView("reader");

        const sessionIdMap: Record<string, string> = {};
        const newSessions = parsedSessions.map((s: any) => {
          const newId =
            Date.now().toString() + Math.random().toString(36).substring(2, 9);
          sessionIdMap[s.id] = newId;
          return { ...s, id: newId, filePath: newPath };
        });
        const newDrawings = parsedDrawings.map((d: any) => ({
          ...d,
          id:
            Date.now().toString() + Math.random().toString(36).substring(2, 9),
          filePath: newPath,
          sessionId:
            d.sessionId && sessionIdMap[d.sessionId]
              ? sessionIdMap[d.sessionId]
              : null,
        }));
        const newNotes = parsedNotes.map((n: any) => ({
          ...n,
          id:
            Date.now().toString() + Math.random().toString(36).substring(2, 9),
          filePath: newPath,
        }));

        await runInTransaction(async () => {
          await db.delete(sessions).where(eq(sessions.filePath, newPath));
          await db.delete(drawings).where(eq(drawings.filePath, newPath));
          await db.delete(notes).where(eq(notes.filePath, newPath));
          if (newSessions.length > 0)
            await db.insert(sessions).values(newSessions);
          if (newDrawings.length > 0)
            await db.insert(drawings).values(newDrawings);
          if (newNotes.length > 0) await db.insert(notes).values(newNotes);
        });
        // Merge-import saved AI lessons/quizzes/chats. Errors are surfaced;
        // never tell the user the project loaded completely after dropping AI data.
        if (parsedAiData) await importAiForFile(parsedAiData, newPath, actualPath);
        await saveDb(true);
        showToast("Blank document loaded successfully!", "success");
        return;
      }

      const existing = await db
        .select()
        .from(recentFiles)
        .where(eq(recentFiles.projectPath, actualPath));

      const defaultName =
        actualPath
          .split(/[/\\]/)
          .pop()
          ?.replace(".margyn", "")
          .replace(".pdf", "") || "Imported Project";
      const displayName = projectData.fileName || defaultName;

      let record: typeof recentFiles.$inferSelect | null = null;
      let pdfBytes: Uint8Array | undefined;

      if (existing.length > 0) {
        // Array length checks do not narrow indexed access when
        // noUncheckedIndexedAccess is enabled. Keep a non-null local record
        // throughout this branch instead of carrying the nullable outer value.
        const existingRecord = existing[0];
        if (!existingRecord) {
          throw new Error("The existing project record could not be loaded from the document library.");
        }

        let activeRecord = existingRecord;
        const existingPdf = await window.electronAPI.loadLibraryFile(
          activeRecord.filePath,
        );
        if (existingPdf) {
          pdfBytes = new Uint8Array(existingPdf);
        } else {
          pdfBytes = Uint8Array.from(
            Buffer.from(projectData.fileBase64, "base64"),
          );
          await window.electronAPI.saveActivePdf(pdfBytes);

          const realLibraryPath = await window.electronAPI.saveLibraryFile(
            pdfBytes,
            displayName + ".pdf",
          );
          const newPath =
            realLibraryPath ||
            "imported-" + Date.now() + "-" + displayName + ".pdf";
          const registeredRecord = await addRecentFile(displayName, newPath, actualPath);
          if (!registeredRecord) {
            throw new Error("The imported document could not be registered in the document library.");
          }
          activeRecord = registeredRecord;
        }
        record = activeRecord;
        await db
          .update(recentFiles)
          .set({ lastOpened: Date.now(), name: displayName })
          .where(eq(recentFiles.id, activeRecord.id));
      } else {
        pdfBytes = Uint8Array.from(
          Buffer.from(projectData.fileBase64, "base64"),
        );
        await window.electronAPI.saveActivePdf(pdfBytes);

        const realLibraryPath = await window.electronAPI.saveLibraryFile(
          pdfBytes,
          displayName + ".pdf",
        );
        const newPath =
          realLibraryPath ||
          "imported-" + Date.now() + "-" + displayName + ".pdf";
        record = await addRecentFile(displayName, newPath, actualPath);
      }

      const importedRecord = record;
      if (!importedRecord || !pdfBytes) {
        throw new Error("The imported project could not be registered in the document library.");
      }
      {
        const importedLastPage = Number.isSafeInteger(projectData.lastPage) && projectData.lastPage > 0
          ? Math.min(projectData.lastPage, Math.max(1, projectData.totalPages || 1))
          : Math.max(1, Number(importedRecord.lastPage) || 1);
        const importedScale = Number.isFinite(projectData.scale) && projectData.scale > 0
          ? Math.min(projectData.scale, 10)
          : (Number(importedRecord.scale) > 0 ? Number(importedRecord.scale) : 1.3);
        const importedCanvasBg = typeof projectData.canvasBg === "string" && projectData.canvasBg.length <= 128
          ? projectData.canvasBg
          : (importedRecord.canvasBg || "#ffffff");
        await db.update(recentFiles).set({ lastPage: importedLastPage, scale: importedScale, canvasBg: importedCanvasBg })
          .where(eq(recentFiles.filePath, importedRecord.filePath));
        const projectRecord = { ...importedRecord, lastPage: importedLastPage, scale: importedScale, canvasBg: importedCanvasBg };
        await saveDb(true);
        await stateRef.current.loadPdfFile(
          pdfBytes,
          projectRecord.name,
          projectRecord.filePath,
          projectData.completed,
          actualPath,
        );

        const sessionIdMap: Record<string, string> = {};
        const newSessions = parsedSessions.map((s: any) => {
          const newId =
            Date.now().toString() + Math.random().toString(36).substring(2, 9);
          sessionIdMap[s.id] = newId;
          return { ...s, id: newId, filePath: importedRecord.filePath };
        });
        const newDrawings = parsedDrawings.map((d: any) => ({
          ...d,
          id:
            Date.now().toString() + Math.random().toString(36).substring(2, 9),
          filePath: importedRecord.filePath,
          sessionId:
            d.sessionId && sessionIdMap[d.sessionId]
              ? sessionIdMap[d.sessionId]
              : null,
        }));
        const newNotes = parsedNotes.map((n: any) => ({
          ...n,
          id:
            Date.now().toString() + Math.random().toString(36).substring(2, 9),
          filePath: importedRecord.filePath,
        }));

        await runInTransaction(async () => {
          await db
            .delete(sessions)
            .where(eq(sessions.filePath, importedRecord.filePath));
          await db
            .delete(drawings)
            .where(eq(drawings.filePath, importedRecord.filePath));
          await db.delete(notes).where(eq(notes.filePath, importedRecord.filePath));
          if (newSessions.length > 0)
            await db.insert(sessions).values(newSessions);
          if (newDrawings.length > 0)
            await db.insert(drawings).values(newDrawings);
          if (newNotes.length > 0) await db.insert(notes).values(newNotes);
        });
        // Merge-import saved AI lessons/quizzes/chats. Errors are surfaced;
        // never tell the user the project loaded completely after dropping AI data.
        if (parsedAiData) await importAiForFile(parsedAiData, importedRecord.filePath, actualPath);
        await saveDb(true);
        showToast("Project loaded successfully!", "success");
      }
    } catch (error) {
      console.error("Failed to load project", error);
      showToast("Failed to load project.", "error");
    }
  }, []);

  stateRef.current.loadProjectFromPath = loadProjectFromPath;

  // ============================================================
  // ✅ NEW: processExternalFile — single entry point for OS file-open
  // ============================================================
  const processExternalFile = useCallback(
    async (type: "pdf" | "margyn", filePath: string) => {
      try {
        if (type === "margyn") {
          await stateRef.current.loadProjectFromPath(filePath);
          return;
        }
        // PDF
        if (!window.electronAPI) return;
        const result = await window.electronAPI.readPdfPath(filePath);
        if (!result || !result.data) return;
        const record = await addRecentFile(result.name, result.libraryPath);
        if (!record) return;
        await stateRef.current.loadPdfFile(
          new Uint8Array(result.data),
          record.name,
          record.filePath,
          record.completed || 0,
          null,
        );
      } catch (e) {
        console.error(`[MARGYN] Failed to open external ${type}:`, e);
        showToast(`Failed to open file.`, "error");
      }
    },
    [],
  );

  // ============================================================
  // ✅ NEW: EARLY listener registration + EARLY notify ready
  // This is the critical fix. Runs BEFORE init so main can send
  // pending files immediately and they get queued.
  // ============================================================
  useEffect(() => {
    if (!window.electronAPI) return;

    let cleanupMargyn: (() => void) | undefined;
    let cleanupPdf: (() => void) | undefined;

    const handleFile = (type: "pdf" | "margyn", path: string) => {
      if (!initCompleteRef.current) {
        pendingExternalFilesRef.current.push({ type, path });
      } else {
        void processExternalFile(type, path);
      }
    };

    if (window.electronAPI.onOpenMargynFile) {
      cleanupMargyn = window.electronAPI.onOpenMargynFile((filePath) => {
        handleFile("margyn", filePath);
      });
    }
    if (window.electronAPI.onOpenPdfFile) {
      cleanupPdf = window.electronAPI.onOpenPdfFile((filePath) => {
        handleFile("pdf", filePath);
      });
    }

    // ✅ Signal main IMMEDIATELY that listeners exist.
    // Main can now flush any pending file it was holding.
    if (!__MARGYN_READY_NOTIFIED) {
      __MARGYN_READY_NOTIFIED = true;
      window.electronAPI.notifyRendererReady?.();
    }

    return () => {
      if (cleanupMargyn) cleanupMargyn();
      if (cleanupPdf) cleanupPdf();
    };
  }, [processExternalFile]);

  // ============================================================
  // ✅ NEW: lazy loading of pdfData when a tab becomes active
  // ============================================================
  useEffect(() => {
    if (!isAppReady || !window.electronAPI) return;
    const wanted = new Set<string>(split.ids);
    if (activeTabId) wanted.add(activeTabId);
    const need = openTabs.filter(
      (t) =>
        wanted.has(t.id) &&
        !t.isBlank &&
        !t.isInfinite &&
        (!t.pdfData || t.pdfData.length === 0) &&
        !loadingPdfPathsRef.current.has(t.filePath),
    );
    for (const tab of need) {
      loadingPdfPathsRef.current.add(tab.filePath);
      (async () => {
        try {
          const data = await window.electronAPI!.loadLibraryFile(tab.filePath);
          if (!data) return;
          setOpenTabs((prev) =>
            prev.map((t) =>
              t.id === tab.id && (!t.pdfData || t.pdfData.length === 0)
                ? { ...t, pdfData: new Uint8Array(data) }
                : t,
            ),
          );
        } catch (e) {
          console.error("[MARGYN] Lazy pdf load failed:", e);
        } finally {
          loadingPdfPathsRef.current.delete(tab.filePath);
        }
      })();
    }
  }, [activeTabId, openTabs, isAppReady, split.ids]);

  // ============================================================
  // ✅ REWRITTEN: init effect
  //    - No longer notifies ready (moved to early effect)
  //    - Sets isAppReady as soon as DB is up (before loading tabs)
  //    - Processes pending external files FIRST
  //    - Restores tab METADATA only (lazy pdfData)
  // ============================================================
  useEffect(() => {
    if (!isInitRef.current) {
      isInitRef.current = true;
      const init = async () => {
        try {
          await getDb();

        } catch (err) {
          console.error("[MARGYN] DB init failed:", err);
        }

        // ✅ SHOW APP NOW. Splash fast-forwards, UI mounts, files get processed.
        setIsAppReady(true);
        initCompleteRef.current = true;

        // ✅ Process any external file queued while init was running.
        const pending = pendingExternalFilesRef.current;
        pendingExternalFilesRef.current = [];
        const hadPendingFiles = pending.length > 0;
        for (const item of pending) {
          try {
            await processExternalFile(item.type, item.path);
          } catch (e) {
            console.error("[MARGYN] Pending file failed:", e);
          }
        }

        // ✅ Restore previously-open tabs — METADATA ONLY (lazy pdfData).
        try {
          const savedTabsStr = await getSetting("openTabsState");
          const savedActiveId = await getSetting("activeTabId");

          if (savedTabsStr) {
            const parsedTabs = JSON.parse(savedTabsStr);
            if (Array.isArray(parsedTabs) && parsedTabs.length > 0) {
              const restoredTabs: OpenTab[] = parsedTabs.map((tab: any) => ({
                ...tab,
                pdfData: new Uint8Array(), // lazy
                isDirty: false,
              }));

              setOpenTabs((prev) => {
                const existingIds = new Set(prev.map((t) => t.id));
                const existingPaths = new Set(prev.map((t) => t.filePath));
                const toAdd = restoredTabs.filter(
                  (t) =>
                    !existingIds.has(t.id) && !existingPaths.has(t.filePath),
                );
                return [...prev, ...toAdd];
              });
              // Restored documents belong in the reader, not the home screen.
              if (!hadPendingFiles) setView("reader");

              // Don't steal active tab if an external file already opened.
              if (!hadPendingFiles && !stateRef.current.activeTabId) {
                const validActive = restoredTabs.find(
                  (t) => t.id === savedActiveId,
                );
                setActiveTabId(validActive?.id || restoredTabs[0]?.id || null);

                // restore the split layout (only if every tab still exists)
                try {
                  const savedSplit = await getSetting("splitState");
                  if (savedSplit) {
                    const sp = JSON.parse(savedSplit);
                    if (
                      Array.isArray(sp?.ids) &&
                      sp.ids.length >= 2 &&
                      sp.ids.length <= 3 &&
                      sp.ids.every((id: string) =>
                        restoredTabs.some((t) => t.id === id),
                      )
                    ) {
                      const okSizes =
                        Array.isArray(sp.sizes) &&
                        sp.sizes.length === sp.ids.length &&
                        sp.sizes.every((n: number) => n > 0);
                      setSplit({
                        ids: sp.ids,
                        sizes: okSizes
                          ? sp.sizes
                          : Array.from(
                              { length: sp.ids.length },
                              () => 1 / sp.ids.length,
                            ),
                      });
                    }
                  }
                } catch {}
              }
            }
          } else if (window.electronAPI && !hadPendingFiles) {
            // Fallback: legacy single-pdf restore
            const data = await window.electronAPI.loadActivePdf();
            const savedPath = await getSetting("activeFilePath");
            if (data && savedPath && !stateRef.current.activeTabId) {
              const recents = await getRecentFiles();
              const currentFile = recents.find(
                (f: any) => f.filePath === savedPath,
              );
              if (currentFile) {
                await stateRef.current.loadPdfFile(
                  new Uint8Array(data),
                  currentFile.name,
                  savedPath,
                  currentFile.completed,
                  currentFile.projectPath,
                );
              }
            }
          }
        } catch (err) {
          console.error("[MARGYN] Failed to restore tabs:", err);
        }
      };
      init();
    }

    const handleFirstClick = () => {
      window.removeEventListener("click", handleFirstClick);
    };
    window.addEventListener("click", handleFirstClick);

    const handleDataChange = () => {
      if (stateRef.current.activeTabId) {
        const activeTab = stateRef.current.openTabs.find(
          (t) => t.id === stateRef.current.activeTabId,
        );
        if (activeTab?.isInfinite) return;
      }
      setIsDirty(true);
      if (stateRef.current.activeTabId) {
        const id = stateRef.current.activeTabId;
        // PERF: this event fires after EVERY stroke and every save. Returning the
        // same array when the tab is already dirty avoids re-rendering the whole
        // (huge) AppContent tree each time.
        setOpenTabs((prev) => {
          const t = prev.find((x) => x.id === id);
          if (!t || t.isDirty) return prev;
          return prev.map((x) => (x.id === id ? { ...x, isDirty: true } : x));
        });
      }
    };
    window.addEventListener("margyn-data-changed", handleDataChange);

    return () => {
      window.removeEventListener("click", handleFirstClick);
      window.removeEventListener("margyn-data-changed", handleDataChange);
    };
  }, [processExternalFile]);

  useEffect(() => {
    if (!window.electronAPI) return;

    // Never let a slow/hanging step block closing the app.
    const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | void> =>
      Promise.race([
        p,
        new Promise<void>((resolve) => setTimeout(resolve, ms)),
      ]);

    const cleanup = window.electronAPI.onAppCloseRequest(async () => {
      // Tell Main immediately that we are alive (disarms its watchdog).
      window.electronAPI?.ackCloseRequest();

      if (isClosingRef.current) return;
      isClosingRef.current = true;

      // 1) Flush pending ink (short, capped).
      try {
        await new Promise<void>((resolve) => {
          const promises: Promise<void>[] = [];
          const timeout = setTimeout(() => resolve(), 1500);

          window.dispatchEvent(
            new CustomEvent("margyn-flush-ink", {
              detail: {
                register: (p: Promise<void>) => {
                  promises.push(Promise.resolve(p).catch(() => {}));
                },
              },
            }),
          );

          if (promises.length === 0) {
            clearTimeout(timeout);
            resolve();
            return;
          }
          Promise.all(promises).finally(() => {
            clearTimeout(timeout);
            resolve();
          });
        });
      } catch (e) {
        console.error("Failed to flush ink on close:", e);
      }

      // 2) Persist DB (capped).
      try {
        await withTimeout(saveDb(true), 2000);
      } catch (e) {
        console.error("Failed to flush DB before close:", e);
      }

      // Infinite canvases autosave continuously -> never ask about them.
      const dirtyTabs = stateRef.current.openTabs.filter(
        (t) => t.isDirty && !t.isInfinite,
      );

      if (dirtyTabs.length === 0) {
        window.electronAPI?.forceCloseApp();
        return;
      }

      const processNextDirtyTab = async (remainingDirty: OpenTab[]) => {
        if (remainingDirty.length === 0) {
          try {
            await withTimeout(saveDb(true), 2000);
          } catch (e) {}
          window.electronAPI?.forceCloseApp();
          return;
        }
        const currentTabToProcess = remainingDirty[0];
        setActiveTabId(currentTabToProcess.id);
        setView("reader");
        setPendingAction(() => () => {
          const newRemaining = remainingDirty.slice(1);
          processNextDirtyTab(newRemaining);
        });
        setShowCloseModal(true);
      };

      processNextDirtyTab(dirtyTabs);
    });
    return cleanup;
  }, []);

  useEffect(() => {
    if (showEndModal) {
      const timer = setTimeout(() => endInputRef.current?.focus(), 150);
      return () => clearTimeout(timer);
    }
  }, [showEndModal]);

  useEffect(() => {
    if (showResetProgressModal) {
      const timer = setTimeout(
        () => resetProgressInputRef.current?.focus(),
        150,
      );
      return () => clearTimeout(timer);
    }
  }, [showResetProgressModal]);

  const getProjectData = async () => {
    if (!activeFilePath) return null;
    // make sure the last stroke / text (still in the 500 ms save debounce, or
    // still being typed) is in the database before it is read
    await flushPendingInk();
    // A project export is a durability boundary: flush both independent global
    // databases before serialising the rows owned by this document.
    await saveDb(true);
    await flushAiDb();
    const db = await getDb();
    const [fileSessions, allDrawings, fileRecords, allNotes] =
      await Promise.all([
        db.select().from(sessions).where(eq(sessions.filePath, activeFilePath)),
        db.select().from(drawings).where(eq(drawings.filePath, activeFilePath)),
        db
          .select()
          .from(recentFiles)
          .where(eq(recentFiles.filePath, activeFilePath)),
        db.select().from(notes).where(eq(notes.filePath, activeFilePath)),
      ]);
    const fileRecord = fileRecords[0];

    const encryptedSessions = await encryptData(fileSessions);
    const encryptedDrawings = await encryptData(allDrawings);
    const encryptedNotes = await encryptData(allNotes);
    // saved AI lessons/quizzes for this document (omitted entirely when there are none)
    let encryptedAi: string | undefined;
    // only SAVED AI data, and only if the user allows it in AI > Data settings.
    // If the AI database cannot be read, fail the export rather than silently
    // creating a project file that is missing lessons, quizzes, or chats.
    const aiSettings = await loadAiSettings();
    if (aiSettings.persistence.includeInProject) {
      const aiData = await exportAiForFile(activeFilePath, activeProjectPath || null);
      if (aiData.results.length > 0 || (aiData.chats && aiData.chats.length > 0)) encryptedAi = await encryptData(aiData);
    }

    return {
      version: "1.0",
      fileName: activeFileName,
      fileBase64: activeTab?.isBlank
        ? ""
        : pdfData
          ? Buffer.from(pdfData).toString("base64")
          : "",
      isBlank: !!activeTab?.isBlank,
      isInfinite: !!activeTab?.isInfinite,
      totalPages: totalPages,
      // Preserve the reader's per-project state inside the portable project,
      // not only in the machine-local recent_files table.
      lastPage: Number.isSafeInteger(currentPage) && currentPage > 0 ? currentPage : (fileRecord?.lastPage || 1),
      scale: Number.isFinite(activeScale) && activeScale > 0 ? activeScale : (fileRecord?.scale || 1.3),
      canvasBg: activeCanvasBg || fileRecord?.canvasBg || "#ffffff",
      completed: fileRecord?.completed || 0,
      sessions: encryptedSessions,
      drawings: encryptedDrawings,
      notes: encryptedNotes,
      ...(encryptedAi ? { ai: encryptedAi } : {}),
    };
  };

  const handleExportMargyn = async (): Promise<boolean> => {
    if (!window.electronAPI) return false;
    if (activeTab?.isInfinite) return false;
    setExportingType("margyn");
    try {
      const projectData = await getProjectData();
      if (!projectData) {
        setExportingType(null);
        return false;
      }

      const defaultDir = await getSetting("defaultExportDir");
      const savedPath = await window.electronAPI.exportProject(
        projectData,
        defaultDir,
      );

      if (savedPath) {
        const previousAudioIdentity = activeProjectPath || activeFilePath;
        if (previousAudioIdentity && !activeTab?.isBlank) {
          try {
            await window.electronAPI.projectAudioMove?.({ fromProjectPath: previousAudioIdentity, toProjectPath: savedPath });
          } catch (error) {
            console.warn("Could not move page audio into the exported project folder:", error);
            showToast("Project exported, but its existing page audio could not be moved. The original audio data was kept.", "warning");
          }
        }
        setActiveProjectPath(savedPath);
        if (activeFilePath && !activeTab?.isBlank) {
          await updateRecentFileProjectPath(activeFilePath, savedPath);
        }
        setIsDirty(false);
        if (activeTabId) {
          const db = await getDb();
          const freshDrawings = await db
            .select()
            .from(drawings)
            .where(eq(drawings.filePath, activeFilePath));
          const freshRecent = (
            await db
              .select()
              .from(recentFiles)
              .where(eq(recentFiles.filePath, activeFilePath))
          )[0];
          const freshSessions = await db
            .select()
            .from(sessions)
            .where(eq(sessions.filePath, activeFilePath));

          const newSnapshot = {
            drawings: freshDrawings,
            recentFile: freshRecent,
            sessions: freshSessions,
          };

          setOpenTabs((prev) =>
            prev.map((t) =>
              t.id === activeTabId
                ? {
                    ...t,
                    projectPath: savedPath,
                    isDirty: false,
                    snapshot: newSnapshot,
                  }
                : t,
            ),
          );
        }
        showToast("Project exported successfully!", "success");
        setShowExportModal(false);
        return true;
      }
      return false;
    } catch (error) {
      console.error("Project export failed:", error);
      showToast(error instanceof Error ? `Project export failed: ${error.message}` : "Failed to export project.", "error");
      return false;
    } finally {
      setExportingType(null);
    }
  };

  const handleExportPdf = async () => {
    if (!window.electronAPI) return;
    setExportingType("pdf");
    try {
      // ✅ ۱. اجبار به ذخیره آخرین خطوطی که هنوز توی دیتابیس سیو نشدن
      await flushPendingInk();

      const db = await getDb();
      const allDrawings = await db
        .select()
        .from(drawings)
        .where(eq(drawings.filePath, activeFilePath));

      const pdfBytes = await generateFlatPdf(
        activeTab?.isBlank ? null : pdfData,
        !!activeTab?.isBlank,
        totalPages,
        allDrawings,
        { viewScale: activeScale }, // ✅ ۲. پاس دادن زوم فعلی برای درست بودن ضخامت خطوط
      );

      const defaultName = activeFileName
        ? activeFileName.replace(/\.[^/.]+$/, "") + ".pdf"
        : "MARGYN_Export.pdf";
      const savedPath = await window.electronAPI.savePdf(pdfBytes, defaultName);

      if (savedPath) {
        showToast("PDF exported successfully with all annotations!", "success");
        setShowExportModal(false);
      }
    } catch (error) {
      console.error("PDF Export Error:", error);
      showToast("Failed to export as PDF.", "error");
    } finally {
      setExportingType(null);
    }
  };

  const handleSaveProject = async (opts?: { silent?: boolean }): Promise<boolean> => {
    const silent = !!opts?.silent;
    if (!window.electronAPI) return false;
    if (activeTab?.isInfinite) return false;

    if (!activeProjectPath) {
      const defaultDir = await getSetting("defaultExportDir");
      try {
        const projectData = await getProjectData();
        if (!projectData) return false;

        const savedPath = await window.electronAPI.saveProject(
          projectData,
          null,
          defaultDir,
        );

        if (savedPath) {
          if (activeFilePath && !activeTab?.isBlank) {
            try {
              await window.electronAPI.projectAudioMove?.({ fromProjectPath: activeFilePath, toProjectPath: savedPath });
            } catch (error) {
              console.warn("Could not move page audio into the newly saved project folder:", error);
              showToast("Project saved, but its existing page audio could not be moved. The original audio data was kept.", "warning");
            }
          }
          setActiveProjectPath(savedPath);
          if (activeFilePath && !activeTab?.isBlank) {
            await updateRecentFileProjectPath(activeFilePath, savedPath);
          }
          setIsDirty(false);

          if (activeTabId) {
            const db = await getDb();
            const freshDrawings = await db
              .select()
              .from(drawings)
              .where(eq(drawings.filePath, activeFilePath));
            const freshRecent = (
              await db
                .select()
                .from(recentFiles)
                .where(eq(recentFiles.filePath, activeFilePath))
            )[0];
            const freshSessions = await db
              .select()
              .from(sessions)
              .where(eq(sessions.filePath, activeFilePath));
            const newSnapshot = {
              drawings: freshDrawings,
              recentFile: freshRecent,
              sessions: freshSessions,
            };

            setOpenTabs((prev) =>
              prev.map((t) =>
                t.id === activeTabId
                  ? {
                      ...t,
                      projectPath: savedPath,
                      isDirty: false,
                      snapshot: newSnapshot,
                    }
                  : t,
              ),
            );
          }
          if (!silent) {
            showToast("Project saved successfully!", "success");
          }
          return true;
        }
        return false;
      } catch (error) {
        if (!silent) showToast("Failed to save project.", "error");
        return false;
      }
    }

    try {
      const projectData = await getProjectData();
      if (!projectData) return false;

      const savedPath = await window.electronAPI.saveProject(
        projectData,
        activeProjectPath,
        null,
      );

      if (savedPath) {
        setIsDirty(false);
        if (activeTabId) {
          const db = await getDb();
          const freshDrawings = await db
            .select()
            .from(drawings)
            .where(eq(drawings.filePath, activeFilePath));
          const freshRecent = (
            await db
              .select()
              .from(recentFiles)
              .where(eq(recentFiles.filePath, activeFilePath))
          )[0];
          const freshSessions = await db
            .select()
            .from(sessions)
            .where(eq(sessions.filePath, activeFilePath));
          const newSnapshot = {
            drawings: freshDrawings,
            recentFile: freshRecent,
            sessions: freshSessions,
          };

          setOpenTabs((prev) =>
            prev.map((t) =>
              t.id === activeTabId
                ? { ...t, isDirty: false, snapshot: newSnapshot }
                : t,
            ),
          );
        }
        if (!silent) {
          showToast("Project saved successfully!", "success");
        }
        return true;
      }
      return false;
    } catch (error) {
      if (!silent) showToast("Failed to save project.", "error");
      return false;
    }
  };

  const handleImportProject = async () => {
    if (!window.electronAPI) return;
    try {
      const defaultDir = await getSetting("defaultExportDir");
      const result = await window.electronAPI.importProject(defaultDir);
      if (!result) return;
      await stateRef.current.loadProjectFromPath(result.filePath);
    } catch (error) {
      showToast("Failed to import project.", "error");
    }
  };

  const handleClearCurrentPage = useCallback(async () => {
    if (!activeFilePath) return;
    try {
      // Flush the last in-progress stroke before deleting persisted rows. Without
      // this, a delayed autosave could resurrect the page immediately after clear.
      await flushPendingInk();
      // The Infinite Canvas does not follow the reader's page number.
      const inkPage = inkPageFor(activeTab, currentPage);
      await clearPageDrawings(activeFilePath, inkPage);
      window.dispatchEvent(
        new CustomEvent(`margyn-clear-page-${inkPage}`, {
          detail: { gid: newGroupId(), filePath: activeFilePath },
        }),
      );
      setIsDirty(true);
    } catch (error) {
      console.error("Failed to clear current page:", error);
      showToast("Failed to clear this page. Please try again.", "error");
    }
  }, [currentPage, activeFilePath, activeTab?.isInfinite]);

  // Any "clear all pages" trigger (shortcut, toolbar menu, ...) only asks for
  // confirmation; the real work happens in handleConfirmClearAll.
  const handleClearAllPages = useCallback(() => {
    if (!activeFilePath) return;
    setShowClearAllModal(true);
  }, [activeFilePath]);

  const handleConfirmClearAll = useCallback(async () => {
    setShowClearAllModal(false);
    if (!activeFilePath) return;
    try {
      await flushPendingInk();
      const rows = await getAllDrawings(activeFilePath);
      const gid = newGroupId();
      registerClearGroup({
        id: gid,
        filePath: activeFilePath,
        rows,
        active: true,
      });
      await clearAllDrawings(activeFilePath);
      window.dispatchEvent(
        new CustomEvent("margyn-clear-all", {
          detail: { gid, filePath: activeFilePath },
        }),
      );
      setIsDirty(true);
    } catch (error) {
      showToast("Failed to clear pages.", "error");
    }
  }, [activeFilePath]);

  useShortcut("pen", () => setTool("pen"));
  useShortcut("eraser", () => setTool("eraser"));

  useShortcut("pan", () => {
    if (activeTab?.isInfinite) setTool(tool === "pan" ? "pen" : "pan");
  });

  useShortcut("newBlank", () => {
    if (view !== "reader") {
      setView("reader");
    }
    setShowNewDocumentModal(true);
  });

  useShortcut("increaseSize", () => {
    if (tool === "text")
      setTextStyle({ textSize: Math.min(textSize + 2, 36) });
    else setSize((prev) => Math.min(prev + 2, 36));
  });
  useShortcut("decreaseSize", () => {
    if (tool === "text")
      setTextStyle({ textSize: Math.max(textSize - 2, 8) });
    else setSize((prev) => Math.max(prev - 2, 8));
  });

  useShortcut("note", () => {
    if (activeFilePath && !activeTab?.isInfinite) setShowNoteModal(true);
  });

  const requestStartSession = useCallback(async () => {
    if (activeSessionFilePath && activeSessionFilePath !== activeFilePath) {
      const db = await getDb();
      const recents = await db
        .select()
        .from(recentFiles)
        .where(eq(recentFiles.filePath, activeSessionFilePath));
      const name = recents.length > 0 ? recents[0].name : "another file";
      showToast(
        `Focus session is active in "${name}". Please end it first.`,
        "error",
      );
      return;
    }

    try {
      await startSession(activeFilePath, totalPages);
    } catch (err: any) {
      if (err.message && err.message.startsWith("SESSION_ACTIVE:")) {
        showToast(
          `Focus session is active in "${err.message.split(":")[1]}".`,
          "error",
        );
      }
    }
  }, [activeSessionFilePath, activeFilePath, startSession, totalPages]);

  useShortcut("startSession", () => {
    if (activeTab?.isInfinite) return;
    if (
      !isActive &&
      !showEndModal &&
      !isCurrentPdfCompleted &&
      activeFilePath &&
      !isSessionSyncing
    ) {
      requestStartSession();
    }
  });

  const handleTryEndSession = () => {
    if (isActive) {
      if (startPage !== null && currentPage < startPage) {
        setShowBackwardErrorModal(true);
      } else setShowEndModal(true);
    } else {
      requestStartSession();
    }
  };

  useShortcut("endSession", () => {
    if (activeTab?.isInfinite) return;
    if (isActive && !showEndModal && !showBackwardErrorModal) {
      if (startPage !== null && currentPage < startPage) {
        setShowBackwardErrorModal(true);
      } else setShowEndModal(true);
    }
  });

  useShortcut("openPdf", handleOpenPdf);
  useShortcut("clearPage", handleClearCurrentPage);
  useShortcut("clearAll", handleClearAllPages);
  // Same action as the broom button in the margin panel: wipes ONLY this
  // page's margin ink (undoable with Ctrl+Z). Only while the margin is visible.
  useShortcut("clearMargin", () => {
    if (!isMarginOpen || !activeFilePath) return;
    window.dispatchEvent(
      new CustomEvent("margyn-clear-margin", {
        detail: { filePath: activeFilePath },
      }),
    );
  });
  useShortcut("toggleMargin", () => setIsMarginOpen((prev) => !prev));
  useShortcut("saveProject", handleSaveProject);

  // Auto-save: when enabled, persist the open project shortly after any change.
  // Requires an existing project path (first save still uses Save / Ctrl+S).
  useEffect(() => {
    if (!isDirty || !activeProjectPath || activeTab?.isInfinite) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const flag = await getSetting("autoSave");
          if (cancelled || flag === "false") return;
          await handleSaveProject({ silent: true });
        } catch (error) {
          console.error("Auto-save failed:", error);
        }
      })();
    }, 1400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isDirty, activeProjectPath, activeTab?.isInfinite, activeTabId]); // handleSaveProject reads latest state

  useShortcut("importProject", handleImportProject);
  useShortcut("exportProject", () => {
    if (pdfData && !activeTab?.isInfinite) setShowExportModal(true);
  });

  const handleConfirmEndSession = async () => {
    if (endText === REQUIRED_END_PHRASE) {
      setShowEndModal(false);
      setEndText("");
      setEndError(false);

      const isCompletedNow = currentPage === totalPages && totalPages > 0;

      if (isCompletedNow) {
        setIsCurrentPdfCompleted(true);
        if (activeFilePath) await markFileCompleted(activeFilePath);
        setShowCongratsModal(true);

        if (activeTabId) {
          setOpenTabs((prev) =>
            prev.map((t) =>
              t.id === activeTabId ? { ...t, isCompleted: true } : t,
            ),
          );
        }
      }
      await endSession();
      setIsDirty(true);
    } else {
      setEndError(true);
      setEndText("");
      endInputRef.current?.focus();
    }
  };

  const handleConfirmResetProgress = async () => {
    if (resetProgressText === REQUIRED_RESET_PHRASE) {
      setShowResetProgressModal(false);
      setResetProgressText("");
      setResetProgressError(false);

      try {
        await resetDocumentProgress(activeFilePath);

        setIsCurrentPdfCompleted(false);
        if (activeTabId) {
          setOpenTabs((prev) =>
            prev.map((t) =>
              t.id === activeTabId
                ? { ...t, isCompleted: false, isDirty: false }
                : t,
            ),
          );
        }

        await syncSessionWithFile(activeFilePath);
        window.dispatchEvent(new Event("margyn-reload-all"));

        showToast(
          "Progress reset successfully. You can start a new session.",
          "success",
        );
      } catch (error) {
        showToast("Failed to reset progress.", "error");
      }
    } else {
      setResetProgressError(true);
      setResetProgressText("");
      resetProgressInputRef.current?.focus();
    }
  };

  const handleModalSave = async () => {
    let success = false;
    if (activeProjectPath) success = await handleSaveProject();
    else success = await handleExportMargyn();

    if (success) {
      setShowCloseModal(false);
      if (pendingAction) {
        pendingAction();
        setPendingAction(null);
      }
    }
  };

  const handleModalDiscard = async () => {
    setShowCloseModal(false);
    setIsDirty(false);

    const tabToDiscard = openTabs.find((t) => t.id === activeTabId);
    if (tabToDiscard && tabToDiscard.snapshot) {
      try {
        const db = await getDb();
        await db
          .delete(drawings)
          .where(eq(drawings.filePath, tabToDiscard.filePath));
        if (tabToDiscard.snapshot.drawings.length > 0) {
          await db.insert(drawings).values(tabToDiscard.snapshot.drawings);
        }

        if (tabToDiscard.snapshot.recentFile) {
          await db
            .update(recentFiles)
            .set({
              lastPage: tabToDiscard.snapshot.recentFile.lastPage,
              scale: tabToDiscard.snapshot.recentFile.scale,
              completed: tabToDiscard.snapshot.recentFile.completed,
              canvasBg: tabToDiscard.snapshot.recentFile.canvasBg,
            })
            .where(eq(recentFiles.filePath, tabToDiscard.filePath));
        }

        await db
          .delete(sessions)
          .where(eq(sessions.filePath, tabToDiscard.filePath));
        if (
          tabToDiscard.snapshot.sessions &&
          tabToDiscard.snapshot.sessions.length > 0
        ) {
          await db.insert(sessions).values(tabToDiscard.snapshot.sessions);
        }

        await saveDb(true);
        // While the whole app is closing there is nothing left to refresh.
        if (!isClosingRef.current) {
          window.dispatchEvent(new Event("margyn-reload-all"));
          try {
            await syncSessionWithFile(tabToDiscard.filePath);
          } catch (e) {}
        }
        stopTimer();

        if (activeTabId) {
          setOpenTabs((prev) =>
            prev.map((t) =>
              t.id === activeTabId
                ? {
                    ...t,
                    isDirty: false,
                    currentPage:
                      tabToDiscard.snapshot?.recentFile?.lastPage || 1,
                    scale: tabToDiscard.snapshot?.recentFile?.scale || 1.3,
                    canvasBg:
                      tabToDiscard.snapshot?.recentFile?.canvasBg || "#ffffff",
                  }
                : t,
            ),
          );
        }
      } catch (e) {
        console.error("Failed to discard changes", e);
      }
    } else {
      if (activeTabId) {
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.id === activeTabId ? { ...t, isDirty: false } : t,
          ),
        );
      }
    }

    if (pendingAction) {
      pendingAction();
      setPendingAction(null);
    }
  };

  const handleModalCancel = () => {
    setShowCloseModal(false);
    setPendingAction(null);
    if (isClosingRef.current) window.electronAPI?.cancelCloseRequest();
    isClosingRef.current = false;
  };

  const handleStartTimer = () => {
    if (!isActive) return;
    setTimerInput("25");
    setShowTimerModal(true);
  };

  const handleConfirmStartTimer = () => {
    const mins = parseInt(timerInput, 10);
    if (isNaN(mins) || mins <= 0) {
      showToast("Please enter a valid number of minutes.", "error");
      return;
    }
    startTimer(mins * 60 * 1000);
    setShowTimerModal(false);
  };

  const showResumeButton =
    !isActive && lastFocusPage !== null && !isCurrentPdfCompleted;

  const splitTabs = split.ids
    .map((id) => openTabs.find((t) => t.id === id))
    .filter((t): t is OpenTab => !!t);

  const toolbarActions = {
    onClearCurrentPage: handleClearCurrentPage,
    onClearAllPages: handleClearAllPages,
    hasText,
  };

  return (
    <ToolbarActionsProvider value={toolbarActions}>
      <SplashScreen isAppReady={isAppReady} />

      {isAppReady && (
        <div className="flex h-full w-full overflow-hidden bg-nm-deep">
          <AppRail view={view} setView={setView} />

          <div className="mg-workspace-column relative z-[1000] flex-1 min-w-0 flex flex-col h-full overflow-hidden">
          <AppHeader
            view={view}
            setView={setView}
            handleClearCurrentPage={handleClearCurrentPage}
            handleClearAllPages={handleClearAllPages}
            hasText={hasText}
            onOpenNewDocument={() => setShowNewDocumentModal(true)}
            handleOpenPdf={handleOpenPdf}
            handleImportProject={handleImportProject}
            setShowExportModal={setShowExportModal}
            activeProjectPath={activeProjectPath}
            isDirty={isDirty}
            handleSaveProject={handleSaveProject}
            activeTab={activeTab}
            activeSessionFilePath={activeSessionFilePath}
            activeFilePath={activeFilePath}
            timerEndsAt={timerEndsAt}
            isActive={isActive}
            isSessionSyncing={isSessionSyncing}
            isCurrentPdfCompleted={isCurrentPdfCompleted}
            showResumeButton={showResumeButton}
            handleTryEndSession={handleTryEndSession}
            handleStartTimer={handleStartTimer}
            pdfData={pdfData}
            handleResetProgress={() => setShowResetProgressModal(true)}
          />

          {view === "reader" && openTabs.length > 0 && (
            <TabsBar
              tabs={openTabs}
              activeTabId={activeTabId}
              onSelectTab={selectTab}
              onCloseTab={handleCloseTab}
              onCloseMultipleTabs={handleCloseMultipleTabs}
              onReorderTabs={handleReorderTabs}
              splitIds={split.ids}
              onSplitTab={handleSplitTab}
              onRemoveFromSplit={handleRemoveFromSplit}
              onExitSplit={handleExitSplit}
              onResetSplitSizes={handleResetSplitSizes}
            />
          )}

          <AppReader
            activeProjectPath={activeProjectPath}
            view={view}
            pdfData={pdfData}
            activeTab={activeTab}
            isMarginOpen={isMarginOpen}
            setIsMarginOpen={setIsMarginOpen}
            activeFilePath={activeFilePath}
            totalPages={totalPages}
            activeCanvasBg={activeCanvasBg}
            setTotalPages={setTotalPages}
            setOpenTabs={setOpenTabs}
            activeTabId={activeTabId}
            handleDeleteBlankPage={handleDeleteBlankPage}
            activeScale={activeScale}
            handleCanvasBgChange={handleCanvasBgChange}
            handleScaleChange={handleScaleChange}
            setHasText={setHasText}
            handleDropPdf={handleDropPdf}
            handleOpenPdf={handleOpenPdf}
            activeFileName={activeFileName}
            syncSessionWithFile={syncSessionWithFile}
            handleSelectLibraryFile={handleSelectLibraryFile}
            handleImportProject={handleImportProject}
            onOpenNote={() => setShowNoteModal(true)}
            hasPageNote={hasPageNote}
            splitTabs={splitTabs}
            splitSizes={split.sizes}
            onSplitSizesChange={handleSplitSizesChange}
            onFocusPane={selectTab}
            onPaneScaleChange={handlePaneScaleChange}
            onPaneCanvasBgChange={handlePaneCanvasBgChange}
            onPaneDocumentLoad={handlePaneDocumentLoad}
            onPaneBlankPageAdded={handlePaneBlankPageAdded}
            getSavedPage={getSavedPage}
            onNavigateToAiResultLocation={navigateToAiResultLocation}
            openDocuments={openTabs.map((t) => ({ filePath: t.filePath, name: t.name, totalPages: t.totalPages, isBlank: t.isBlank, isInfinite: t.isInfinite }))}
            currentPage={currentPage}
            onOpenPdf={handleOpenPdf}
            onOpenNewDocument={() => setShowNewDocumentModal(true)}
          />

          <AppModals
            showEndModal={showEndModal}
            setShowEndModal={setShowEndModal}
            showBackwardErrorModal={showBackwardErrorModal}
            setShowBackwardErrorModal={setShowBackwardErrorModal}
            startPage={startPage}
            showCongratsModal={showCongratsModal}
            setShowCongratsModal={setShowCongratsModal}
            activeFileName={activeFileName}
            showCloseModal={showCloseModal}
            handleModalSave={handleModalSave}
            handleModalDiscard={handleModalDiscard}
            handleModalCancel={handleModalCancel}
            showTimerModal={showTimerModal}
            setShowTimerModal={setShowTimerModal}
            timerInput={timerInput}
            setTimerInput={setTimerInput}
            handleConfirmStartTimer={handleConfirmStartTimer}
            showExportModal={showExportModal}
            setShowExportModal={setShowExportModal}
            handleExportPdf={handleExportPdf}
            handleExportMargyn={handleExportMargyn}
            exportingType={exportingType}
            toast={toast}
            endText={endText}
            setEndText={setEndText}
            endError={endError}
            setEndError={setEndError}
            endInputRef={endInputRef}
            handleConfirmEndSession={handleConfirmEndSession}
            showResetProgressModal={showResetProgressModal}
            setShowResetProgressModal={setShowResetProgressModal}
            resetProgressText={resetProgressText}
            setResetProgressText={setResetProgressText}
            resetProgressError={resetProgressError}
            setResetProgressError={setResetProgressError}
            resetProgressInputRef={resetProgressInputRef}
            handleConfirmResetProgress={handleConfirmResetProgress}
            showNewDocumentModal={showNewDocumentModal}
            setShowNewDocumentModal={setShowNewDocumentModal}
            handleCreateBlankDocument={handleCreateBlankDocument}
            showClearAllModal={showClearAllModal}
            setShowClearAllModal={setShowClearAllModal}
            handleConfirmClearAll={handleConfirmClearAll}
          />

          <NoteModal
            isOpen={showNoteModal && !activeTab?.isInfinite}
            onClose={() => setShowNoteModal(false)}
            filePath={activeFilePath}
            pageNumber={currentPage}
            onSave={() => {
              setPageNoteRefreshKey((version) => version + 1);
              setIsDirty(true);
              if (activeTabId) {
                setOpenTabs((prev) =>
                  prev.map((t) =>
                    t.id === activeTabId ? { ...t, isDirty: true } : t,
                  ),
                );
              }
            }}
          />
          </div>
        </div>
      )}
    </ToolbarActionsProvider>
  );
}
