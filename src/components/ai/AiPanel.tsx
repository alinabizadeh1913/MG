"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ClipboardList, Library, Plug, Settings2, Globe2, X } from "lucide-react";
import { AiMark, AI_TAB_KEY } from "./AiPanelHost";
import { useSession } from "@/providers/SessionProvider";
import { acquirePdfDoc, getPdfDoc } from "@/ai/pdfRegistry";
import { parsePageSpec } from "@/ai/pdfExtract";
import { resolveRelativePageSelection } from "@/ai/relativePageSelection";
import { loadProviders, candidateChain } from "@/ai/client";
import type { AiKind, AiSettings, AiSettingsPatch, ProviderMeta } from "@/ai/types";
import { DEFAULT_AI_SETTINGS } from "@/ai/types";
import { builtinsFor, type PromptTemplate } from "@/ai/templates";
import type { RunCtx } from "@/ai/services";
import * as store from "@/db/ai";
import { canSave as canSavePolicy, scopeForNew, type PersistCategory } from "@/ai/persistence";
import { AiProvider, type AiCtxValue, type SourceSelection, type Tab } from "./aiContext";
import { ProviderSetup } from "./ProviderSetup";
import { TemplateManager } from "./TemplateManager";
import { LessonWorkspace } from "./LessonWorkspace";
import { QuizWorkspace } from "./QuizWorkspace";
import { AiBridgeController } from "./AiBridgeController";
import { LibraryView } from "./LibraryView";
import ExternalAiBrowser from "./ExternalAiBrowser";
import { AiSettingsView } from "./AiSettingsView";
import { Btn, cx } from "./ui";

const W_KEY = "margyn_ai_width";
const VALID_TABS: Tab[] = ["lesson", "quiz", "library", "providers", "external", "settings"];
function readSavedTab(): Tab {
  try {
    const raw = localStorage.getItem(AI_TAB_KEY);
    if (raw && (VALID_TABS as string[]).includes(raw)) return raw as Tab;
  } catch { /* ignore */ }
  return "lesson";
}
/** Preferred minimum so form controls stay usable; never forced above panelMax(). */
const MIN_W_PREF = 560;
/**
 * Hard ceiling: half of the panel's parent (the reader <main> row).
 * No absolute pixel cap — works the same on a laptop and a 34″ ultrawide.
 */
function measureParentWidth(el: HTMLElement | null): number {
  if (typeof window === "undefined") return 1280;
  const parent = el?.parentElement;
  if (parent && parent.clientWidth > 0) return parent.clientWidth;
  return window.innerWidth;
}

interface Props {
  open: boolean;
  onClose: () => void;
  filePath: string | null;
  fileName: string;
  totalPages: number;
  isPdf: boolean;
  onNavigateToResultLocation: (filePath: string | null, page: number) => Promise<boolean>;
  requestedTab?: { tab: string } | null;
  pendingAiStatus?: { id: number; message: string; tone: "ok" | "bad" } | null;
  onAiStatusConsumed?: (id: number) => void;
}

export default function AiPanel({ open, onClose, filePath, fileName, totalPages, isPdf, onNavigateToResultLocation, requestedTab, pendingAiStatus, onAiStatusConsumed }: Props) {
  const { currentPage } = useSession();
  const [tab, setTabState] = useState<Tab>(() => readSavedTab());
  const tabRef = useRef<Tab>(tab);
  tabRef.current = tab;
  const [externalFullscreen, setExternalFullscreen] = useState(false);
  useEffect(() => {
    const onFs = (event: Event) => {
      const active = (event as CustomEvent<{ active?: boolean }>).detail?.active === true;
      setExternalFullscreen(active);
    };
    window.addEventListener("margyn-external-ai-fullscreen", onFs as EventListener);
    return () => window.removeEventListener("margyn-external-ai-fullscreen", onFs as EventListener);
  }, []);
  const setTab = useCallback((next: Tab | ((prev: Tab) => Tab)) => {
    setTabState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      if (!(VALID_TABS as string[]).includes(value)) return prev;
      try { localStorage.setItem(AI_TAB_KEY, value); } catch { /* ignore */ }
      return value;
    });
  }, []);
  useEffect(() => {
    const onTab = (e: Event) => {
      const t = (e as CustomEvent).detail?.tab as Tab | undefined;
      if (!t || !(VALID_TABS as string[]).includes(t)) return;
      // Bridge shortcuts must not yank the user out of the External AI workspace.
      // Status toasts still render on the shared panel footer for every tab.
      if (tabRef.current === "external" && (t === "lesson" || t === "quiz")) return;
      setTab(t);
    };
    if (requestedTab?.tab) onTab(new CustomEvent("margyn-ai-tab", { detail: requestedTab }));
    window.addEventListener("margyn-ai-tab", onTab as EventListener);
    return () => window.removeEventListener("margyn-ai-tab", onTab as EventListener);
  }, [requestedTab, setTab]);

  // Chat (and other surfaces) can save preferredProvider / models; keep this panel in sync.
  useEffect(() => {
    const onSettingsChanged = () => {
      void (async () => {
        try {
          const s = await store.loadAiSettings();
          settingsRef.current = s;
          setSettings(s);
        } catch { /* ignore */ }
      })();
    };
    window.addEventListener("margyn-ai-settings-changed", onSettingsChanged as EventListener);
    return () => window.removeEventListener("margyn-ai-settings-changed", onSettingsChanged as EventListener);
  }, []);
  const panelRef = useRef<HTMLElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const panelMax = () => Math.max(320, Math.floor(measureParentWidth(panelRef.current) * 0.5));
  const panelMin = () => Math.min(MIN_W_PREF, panelMax());
  const [width, setWidth] = useState(() => {
    try {
      const saved = +(localStorage.getItem(W_KEY) || 0);
      const fallback = 640;
      return saved >= 320 ? saved : fallback;
    } catch { return 640; }
  });
  // Clamp to the live 50% ceiling on mount and whenever the window / parent resizes.
  useEffect(() => {
    const clamp = () => {
      const max = panelMax();
      const min = panelMin();
      setWidth((w) => {
        const next = Math.min(max, Math.max(min, w));
        return next === w ? w : next;
      });
    };
    clamp();
    const ro = typeof ResizeObserver !== "undefined" && panelRef.current?.parentElement
      ? new ResizeObserver(clamp) : null;
    if (ro && panelRef.current?.parentElement) ro.observe(panelRef.current.parentElement);
    window.addEventListener("resize", clamp);
    return () => { ro?.disconnect(); window.removeEventListener("resize", clamp); };
  }, [open]);
  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [providers, setProviders] = useState<ProviderMeta[]>([]);
  const [secureStorage, setSecureStorage] = useState(true);
  const [custom, setCustom] = useState<PromptTemplate[]>([]);
  const [customQ, setCustomQ] = useState<PromptTemplate[]>([]);
  const [ready, setReady] = useState(false);
  const [bridgeOk, setBridgeOk] = useState(true);
  const [tplModal, setTplModal] = useState<AiKind | null>(null);
  const [pendingOpen, setPendingOpen] = useState<{ id: string; kind: AiKind } | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "bad"; at?: number } | null>(null);
  const [source, setSourceState] = useState<SourceSelection>({ mode: "current", spec: "", text: "", rangeMode: "absolute", relativeStartOffset: 0, relativeEndOffset: 0 });
  const sourceHydratedForRef = useRef<string | null>(null);
  const skipSourcePersistRef = useRef(false);
  const sourceStorageKey = filePath ? `margyn.ai.source-selection.v1:${encodeURIComponent(filePath)}` : null;
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const providersRef = useRef(providers); providersRef.current = providers;

  /* ---- load once ---- */
  const refreshProviders = useCallback(async () => {
    try { const r = await loadProviders(); setProviders(r.providers); setSecureStorage(r.secureStorage); setBridgeOk(true); window.dispatchEvent(new CustomEvent("margyn-providers-changed")); }
    catch { setBridgeOk(false); }
  }, []);
  const reloadTemplates = useCallback(async () => {
    const [l, q] = await Promise.all([store.listTemplates("lesson"), store.listTemplates("quiz")]);
    setCustom(l); setCustomQ(q);
  }, []);
  useEffect(() => {
    let live = true;
    (async () => {
      const s = await store.loadAiSettings().catch(() => DEFAULT_AI_SETTINGS);
      if (!live) return;
      setSettings(s);
      await Promise.all([refreshProviders(), reloadTemplates().catch(() => {})]);
      if (live) setReady(true);
    })();
    return () => { live = false; };
  }, [refreshProviders, reloadTemplates]);

  // Migrate old auto-fallback settings away and select only a verified free route.
  useEffect(() => {
    if (!providers.length) return;
    const s = settingsRef.current;
    const safe = { ...s, fallbacks: [] };
    const candidate = candidateChain({ ...safe, preferredProvider: s.preferredProvider }, providers)[0]
      ?? candidateChain({ ...safe, preferredProvider: null }, providers)[0];
    const nextPreferred = candidate?.providerId ?? null;
    if (s.fallbacks.length || s.preferredProvider !== nextPreferred) {
      void updateSettings({ preferredProvider: nextPreferred, fallbacks: [] });
    }
  }, [providers]); // eslint-disable-line react-hooks/exhaustive-deps

  const updateSettings = useCallback(async (patch: AiSettingsPatch) => {
    try {
      const next = await store.updateAiSettings(patch);
      settingsRef.current = next;
      setSettings(next);
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("margyn-ai-settings-changed"));
      return true;
    } catch (error) {
      // Do not leave unsaved optimistic state in memory: restore the last
      // durable snapshot so later edits cannot build on a write that failed.
      const persisted = await store.loadAiSettings().catch(() => DEFAULT_AI_SETTINGS);
      settingsRef.current = persisted;
      setSettings(persisted);
      const detail = error instanceof Error && error.message ? ` ${error.message}` : "";
      setToast({ msg: `Could not save AI settings.${detail}`, tone: "bad" });
      return false;
    }
  }, []);

  /* ---- source ---- */
  // Keep the source selector independent for each PDF. Only selection metadata
  // is persisted; pasted text is intentionally not written to localStorage.
  useEffect(() => {
    skipSourcePersistRef.current = true;
    if (!sourceStorageKey) {
      sourceHydratedForRef.current = null;
      setSourceState({ mode: isPdf ? "current" : "text", spec: "", text: "", rangeMode: "absolute", relativeStartOffset: 0, relativeEndOffset: 0 });
      return;
    }
    let restored: SourceSelection = { mode: isPdf ? "current" : "text", spec: "", text: "", rangeMode: "absolute", relativeStartOffset: 0, relativeEndOffset: 0 };
    try {
      const raw = localStorage.getItem(sourceStorageKey);
      if (raw) {
        const value = JSON.parse(raw) as Partial<SourceSelection>;
        const mode = value.mode === "range" ? "range" : value.mode === "current" ? "current" : "current";
        const rangeMode = value.rangeMode === "relative" ? "relative" : "absolute";
        const safeOffset = (input: unknown) => Number.isSafeInteger(input) ? Math.max(-400, Math.min(400, Number(input))) : 0;
        restored = {
          mode: isPdf ? mode : "text",
          spec: typeof value.spec === "string" ? value.spec.slice(0, 4000) : "",
          text: "",
          rangeMode,
          relativeStartOffset: safeOffset(value.relativeStartOffset),
          relativeEndOffset: safeOffset(value.relativeEndOffset),
        };
      }
    } catch { /* malformed per-document selection is ignored */ }
    sourceHydratedForRef.current = sourceStorageKey;
    setSourceState(restored);
  }, [sourceStorageKey, isPdf]);
  useEffect(() => {
    if (skipSourcePersistRef.current) { skipSourcePersistRef.current = false; return; }
    if (!sourceStorageKey || sourceHydratedForRef.current !== sourceStorageKey) return;
    try {
      localStorage.setItem(sourceStorageKey, JSON.stringify({
        mode: source.mode === "text" ? "current" : source.mode,
        spec: source.spec,
        rangeMode: source.rangeMode === "relative" ? "relative" : "absolute",
        relativeStartOffset: source.relativeStartOffset ?? 0,
        relativeEndOffset: source.relativeEndOffset ?? 0,
      }));
    } catch { /* best-effort local preference */ }
  }, [sourceStorageKey, source]);
  const setSource = useCallback((p: Partial<SourceSelection>) => setSourceState((s) => ({ ...s, ...p })), []);
  const resolvePages = useCallback((): { pages: number[]; error?: string } => {
    if (!isPdf) return { pages: [], error: "Open a PDF to select pages." };
    if (source.mode === "current") return { pages: [Math.max(1, currentPage)] };
    if (source.mode === "range") {
      if (source.rangeMode === "relative") {
        const startOffset = Number.isSafeInteger(source.relativeStartOffset) ? Number(source.relativeStartOffset) : 0;
        const endOffset = Number.isSafeInteger(source.relativeEndOffset) ? Number(source.relativeEndOffset) : 0;
        return resolveRelativePageSelection(currentPage, totalPages, startOffset, endOffset);
      }
      if (!source.spec.trim()) return { pages: [], error: "Enter pages such as 3-5, or use all." };
      if (/^(all|تمام|همه)$/i.test(source.spec.trim())) {
        if (totalPages < 1) return { pages: [], error: "The PDF page count is not available yet. Try again in a moment." };
        if (totalPages > 400) return { pages: [], error: "Select a smaller range (up to 400 pages at a time)." };
        return { pages: Array.from({ length: totalPages }, (_, index) => index + 1) };
      }
      // The acquired PDF.js document validates the real upper bound at send
      // time; tab metadata may still be zero during a lazy restore.
      return parsePageSpec(source.spec, totalPages > 0 ? totalPages : Number.MAX_SAFE_INTEGER);
    }
    return { pages: [] };
  }, [isPdf, source, totalPages, currentPage]);

  /* ---- templates ---- */
  const templates = useMemo(() => ({ lesson: [...custom, ...builtinsFor("lesson")], quiz: [...customQ, ...builtinsFor("quiz")] }), [custom, customQ]);

  /* ---- toast ---- */
  // Clear the previous dismiss timer so a new notify() is never wiped early by an
  // older timeout (common during export progress + final success on External AI).
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback((msg: string, tone: "ok" | "bad" = "ok") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    // `at` forces a new object identity so repeated identical messages still re-render.
    setToast({ msg, tone, at: Date.now() });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4200);
  }, []);

  useEffect(() => {
    if (!pendingAiStatus) return;
    notify(pendingAiStatus.message, pendingAiStatus.tone);
    onAiStatusConsumed?.(pendingAiStatus.id);
  }, [pendingAiStatus, notify, onAiStatusConsumed]);

  /* ---- run context with provider-switch hooks ---- */
  const makeRunCtx = useCallback((signal: AbortSignal, extra: Partial<RunCtx> = {}): RunCtx => ({
    settings: settingsRef.current,
    providers: providersRef.current,
    signal,
    hooks: {
      askSwitch: async (from, to, error) => {
        const msg = `${error.message}\n\nSwitch to ${to.providerId} · ${to.model}?\n(Previous: ${from.providerId} · ${from.model})`;
        if (typeof window !== "undefined" && typeof window.confirm === "function") return window.confirm(msg);
        return false;
      },
      onSwitched: (from, to) => {
        notify(`Switched ${from.providerId} → ${to.providerId} (${to.model})`, "ok");
      },
    },
    ...extra,
  }), [notify]);

  const openResult = useCallback((id: string, kind: AiKind) => {
    void (async () => {
      const result = await store.getResult(id);
      if (!result) {
        notify("This saved item no longer exists.", "bad");
        return;
      }
      if (!result.filePath) {
        notify("This saved item has no linked document page and cannot be restored here.", "bad");
        return;
      }
      const meta = result.meta && typeof result.meta === "object" ? result.meta : {};
      const anchor = Number(result.anchorPage ?? meta.anchorPage);
      const targetPage = Number.isSafeInteger(anchor) && anchor > 0
        ? anchor
        : result.pages.find((page) => Number.isSafeInteger(page) && page > 0);
      if (!targetPage) {
        notify("This saved item has no valid owner page.", "bad");
        return;
      }
      const navigated = await onNavigateToResultLocation(result.filePath, targetPage);
      if (!navigated) {
        notify("The source page was not opened. The saved item remains in Saved.", "bad");
        return;
      }
      setPendingOpen({ id, kind });
      setTab(kind);
    })().catch(() => {
      notify("Could not restore the source page. The saved item was not opened.", "bad");
    });
  }, [onNavigateToResultLocation, notify]);

  /* ---- resize ---- */
  const drag = useRef<{ x: number; w: number } | null>(null);
  const liveWidth = useRef(width);
  liveWidth.current = width;
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag.current = { x: e.clientX, w: liveWidth.current };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const next = Math.min(panelMax(), Math.max(panelMin(), drag.current.w + (drag.current.x - e.clientX)));
    liveWidth.current = next;
    setWidth(next);
  };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    try { localStorage.setItem(W_KEY, String(liveWidth.current)); } catch {}
  };
  const onHandleKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); const w = Math.min(panelMax(), Math.max(panelMin(), width + (e.key === "ArrowLeft" ? 20 : -20))); setWidth(w); try { localStorage.setItem(W_KEY, String(w)); } catch {} }
  };

  const getDoc = useCallback(() => (filePath ? getPdfDoc(filePath) : undefined), [filePath]);
  const acquireDoc = useCallback(() => {
    if (!filePath) return Promise.reject(new Error("Open a PDF first."));
    return acquirePdfDoc(filePath);
  }, [filePath]);

  const ctx: AiCtxValue = useMemo(() => ({
    settings, updateSettings, providers, secureStorage, refreshProviders, templates, reloadTemplates,
    openTemplates: (k) => setTplModal(k), filePath, fileName, totalPages, currentPage, isPdf, getDoc, acquireDoc, source, setSource, resolvePages,
    makeRunCtx, goTab: setTab, openResult, notify, pendingOpen, clearPendingOpen: () => setPendingOpen(null), lastDiag: null,
    scopeFor: (c: PersistCategory) => scopeForNew(settings.persistence, c), canSave: (c: PersistCategory) => canSavePolicy(settings.persistence, c),
  }), [settings, updateSettings, providers, secureStorage, refreshProviders, templates, reloadTemplates, filePath, fileName, totalPages, currentPage, isPdf, getDoc, acquireDoc, source, setSource, resolvePages, makeRunCtx, openResult, notify, pendingOpen]);

  const chain = useMemo(() => candidateChain(settings, providers), [settings, providers]);
  const active = chain[0];
  const tabs: { id: Tab; label: string; shortLabel: string; icon: React.ReactNode }[] = [
    { id: "lesson", label: "Lesson", shortLabel: "Lesson", icon: <BookOpen size={14} /> },
    { id: "quiz", label: "Quiz", shortLabel: "Quiz", icon: <ClipboardList size={14} /> },
    { id: "library", label: "Saved", shortLabel: "Saved", icon: <Library size={14} /> },
    { id: "providers", label: "Providers", shortLabel: "API", icon: <Plug size={14} /> },
    { id: "external", label: "External AI", shortLabel: "External", icon: <Globe2 size={14} /> },
    { id: "settings", label: "Settings", shortLabel: "Settings", icon: <Settings2 size={14} /> },
  ];
  // Unified top bar: reserve space for AI mark + close; tabs share the middle.
  // Narrow: icon only. Medium: icon + short label. Wide: icon + full label.
  const tabDensity = width < 420 ? "icon" : width < 560 ? "short" : "full";
  const onTabKey = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === tab);
    if (e.key === "ArrowRight") { setTab(tabs[(i + 1) % tabs.length].id); e.preventDefault(); }
    if (e.key === "ArrowLeft") { setTab(tabs[(i - 1 + tabs.length) % tabs.length].id); e.preventDefault(); }
  };

  // When the user switches PDF page / file / AI tab, show the panel from the top
  // so a restored lesson or quiz starts at the beginning — not mid-scroll.
  useEffect(() => {
    const el = scrollBodyRef.current;
    if (!el) return;
    el.scrollTop = 0;
  }, [currentPage, filePath, tab]);

  return (
    <aside
      ref={panelRef}
      aria-label="AI study assistant"
      aria-hidden={!open}
      className={cx(
        "mg-ai mg-panel relative z-20 flex h-full min-w-0 shrink-0 flex-col overflow-hidden border-s border-[var(--mg-border)] bg-[radial-gradient(ellipse_at_top_right,rgb(var(--nm-accent)/.07),transparent_35%),var(--mg-bg)] shadow-[-18px_0_50px_rgba(0,0,0,.16)]",
        !open && "hidden",
        // Expand this same, still-mounted panel in place. Keeping the External AI
        // subtree mounted preserves the native WebContentsView and its session.
        externalFullscreen && "mg-ai-fullscreen !fixed !inset-x-0 !bottom-0 !top-[var(--titlebar-height)] !z-[1900] !h-auto !w-auto !max-w-none !border-0 !shadow-none",
      )}
      style={externalFullscreen ? undefined : { width, maxWidth: "50%" }}
    >
      <div role="separator" aria-orientation="vertical" aria-label="Resize AI panel" tabIndex={0} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onLostPointerCapture={onUp} onKeyDown={onHandleKey} onDoubleClick={() => onClose()}
        className={cx("group absolute -start-2.5 top-0 z-40 flex h-full w-5 cursor-col-resize items-center justify-center bg-transparent outline-none hover:bg-[rgb(var(--nm-accent)/0.06)] focus-visible:bg-[rgb(var(--nm-accent)/0.1)]", externalFullscreen && "hidden")}><span className="h-20 w-[3px] rounded-full bg-[var(--mg-border)] shadow-[0_0_0_1px_rgba(0,0,0,.22)] transition-all group-hover:h-28 group-hover:w-1 group-hover:bg-[var(--mg-accent)]" /></div>
      {/* Single unified top bar: AI mark | tabs | close — equal edge padding, no title / ZERO-COST chip */}
      <header className={cx("flex items-center gap-1.5 border-b border-[var(--mg-border)] px-2 py-1.5", externalFullscreen && "hidden")}>
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[rgb(var(--nm-accent)/.14)] text-[var(--mg-accent)]"
          title={active ? `${active.providerId} · ${active.model}` : "AI study assistant"}
          aria-hidden="true"
        >
          <AiMark size={15} />
        </span>
        <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-[var(--mg-border)]" />
        <div
          role="tablist"
          aria-label="AI sections"
          onKeyDown={onTabKey}
          className="grid min-w-0 flex-1 items-stretch"
          style={{
            gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`,
            columnGap: tabDensity === "full" ? 5 : tabDensity === "short" ? 3 : 2,
          }}
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              id={`ai-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`ai-pane-${t.id}`}
              aria-label={t.label}
              title={t.label}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              className={cx(
                "flex min-w-0 w-full items-center justify-center rounded-lg border text-center font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)]",
                tabDensity === "icon"
                  ? "min-h-[32px] flex-col gap-0 px-0.5 py-1"
                  : tabDensity === "short"
                    ? "min-h-[34px] flex-row gap-1 px-0.5 py-1 text-[9px] leading-none"
                    : "min-h-[34px] flex-row gap-1.5 px-1 py-1.5 text-[11px]",
                tab === t.id
                  ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.16)] text-[var(--mg-accent)] shadow-[0_0_0_1px_rgb(var(--nm-accent)/0.18)]"
                  : "border-transparent text-[var(--mg-muted)] hover:border-[var(--mg-border)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]",
              )}
            >
              <span className="shrink-0 [&>svg]:h-[14px] [&>svg]:w-[14px]">{t.icon}</span>
              {tabDensity !== "icon" && (
                <span className="min-w-0 max-w-full truncate whitespace-nowrap">
                  {tabDensity === "short" ? t.shortLabel : t.label}
                </span>
              )}
            </button>
          ))}
        </div>
        <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-[var(--mg-border)]" />
        <Btn size="sm" onClick={onClose} aria-label="Close AI panel" className="shrink-0">
          <X size={15} />
        </Btn>
      </header>
      {/* Modal host sits below the tab strip so dialogs cover the body only. */}
      <div data-ai-modal-root="" className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scrollBodyRef} className={cx("min-h-0 flex-1", tab === "external" ? "overflow-hidden" : "overflow-y-auto")} role="tabpanel" id={`ai-pane-${tab}`} aria-labelledby={`ai-tab-${tab}`}>
          <div className={cx("h-full min-h-0", tab === "external" ? "block" : "hidden")}>
            <ExternalAiBrowser active={open && tab === "external"} />
          </div>
          {tab !== "external" && !bridgeOk && (
            <div className="p-6 text-center text-[13px] text-[var(--mg-muted)]">AI features run inside the MARGYN desktop app.</div>
          )}
          {tab !== "external" && bridgeOk && !ready && (
            <div className="p-6 text-center text-[12px] text-[var(--mg-muted)]">Loading…</div>
          )}
          {bridgeOk && ready && (
            <AiProvider value={ctx}>
              {/* Stays mounted on the External AI tab so its shortcuts are never lost. */}
              <AiBridgeController />
              {tab !== "external" && <>
                <LessonWorkspace active={tab === "lesson"} />
                <QuizWorkspace active={tab === "quiz"} />
                <div className={tab === "library" ? "block" : "hidden"}><LibraryView /></div>
                {tab === "providers" && <ProviderSetup />}
                {tab === "settings" && <AiSettingsView />}
                {tplModal && <TemplateManager kind={tplModal} onClose={() => setTplModal(null)} />}
              </>}
            </AiProvider>
          )}
        </div>
        {toast && (
          <div
            key={toast.at ?? toast.msg}
            data-ai-status-toast=""
            role="status"
            className={cx(
              "pointer-events-none absolute bottom-3 start-3 end-3 z-[200] rounded-lg px-3 py-2 text-[12px] shadow-lg",
              toast.tone === "ok" ? "bg-emerald-600 text-white" : "bg-red-600 text-white",
            )}
          >
            {toast.msg}
          </div>
        )}
      </div>
    </aside>
  );
}
