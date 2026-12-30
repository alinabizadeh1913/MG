"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, CircleHelp, Copy, ExternalLink, Globe2, Home, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, X, Maximize2, Minimize2 } from "lucide-react";
import { BrandIcon } from "./BrandIcon";
import { AiModalLayer, cx } from "./ui";
import { useContextMenu } from "@/providers/ContextMenuProvider";
import { useShortcuts } from "@/providers/ShortcutProvider";
import { useDomOverlayOpen } from "./useDomOverlayOpen";
import ExternalAiLoading from "./ExternalAiLoading";

type ExternalProvider = { id: string; name: string; company: string; url: string; brand: string; category: string };
type ExternalAccount = { id: string; name: string; createdAt: number; updatedAt: number; order: number; tabs: Array<{ id: string; providerId: string; title: string }>; activeTabId: string | null };
type BrowserTab = { id: string; providerId: string; title: string; url?: string };
const OLD_TAB_STORAGE_KEY = "margyn.external-ai-browser.tabs.v1";
const OLD_ACTIVE_TAB_STORAGE_KEY = "margyn.external-ai-browser.active.v1";
const FALLBACK_PROVIDERS: ExternalProvider[] = [
  { id: "chatgpt", name: "ChatGPT", company: "OpenAI", url: "https://chatgpt.com/", brand: "openai", category: "General" },
  { id: "grok", name: "Grok", company: "xAI", url: "https://grok.com/", brand: "grok", category: "General" },
  { id: "claude", name: "Claude", company: "Anthropic", url: "https://claude.ai/", brand: "claude", category: "General" },
  { id: "gemini", name: "Gemini", company: "Google", url: "https://gemini.google.com/app", brand: "gemini", category: "General" },
  { id: "deepseek", name: "DeepSeek", company: "DeepSeek", url: "https://chat.deepseek.com/", brand: "deepseek", category: "General" },
  { id: "qwen", name: "Qwen Chat", company: "Alibaba", url: "https://chat.qwen.ai/", brand: "qwen", category: "General" },
  { id: "copilot", name: "Copilot", company: "Microsoft", url: "https://copilot.microsoft.com/", brand: "copilot", category: "General" },
  { id: "perplexity", name: "Perplexity", company: "Perplexity AI", url: "https://www.perplexity.ai/", brand: "perplexity", category: "Research" },
  { id: "mistral", name: "Le Chat", company: "Mistral AI", url: "https://chat.mistral.ai/", brand: "mistral", category: "General" },
  { id: "poe", name: "Poe", company: "Quora", url: "https://poe.com/", brand: "poe", category: "Multi-model" },
  { id: "meta-ai", name: "Meta AI", company: "Meta", url: "https://www.meta.ai/", brand: "metaai", category: "General" },
  { id: "kimi", name: "Kimi", company: "Moonshot AI", url: "https://www.kimi.com/", brand: "kimi", category: "General" },
  { id: "you", name: "You.com", company: "You.com", url: "https://you.com/", brand: "you", category: "Research" },
  { id: "huggingchat", name: "HuggingChat", company: "Hugging Face", url: "https://huggingface.co/chat/", brand: "huggingface", category: "Multi-model" },
  { id: "pi", name: "Pi", company: "Inflection AI", url: "https://hey.pi.ai/", brand: "pi", category: "General" },
  { id: "dola", name: "Dola", company: "ByteDance", url: "https://www.dola.com/chat/", brand: "dola", category: "General" },
  { id: "z-ai", name: "Z.ai Chat", company: "Zhipu AI", url: "https://chat.z.ai/", brand: "zai", category: "General" },
  { id: "minimax", name: "MiniMax Agent", company: "MiniMax", url: "https://agent.minimax.io/", brand: "minimax", category: "General" },
  { id: "longcat", name: "LongCat", company: "Meituan", url: "https://longcat.ai/", brand: "longcat", category: "General" },
  { id: "duck-ai", name: "Duck.ai", company: "DuckDuckGo", url: "https://duck.ai/", brand: "duckduckgo", category: "Research" },
  { id: "kagi", name: "Kagi Assistant", company: "Kagi", url: "https://kagi.com/assistant", brand: "kagi", category: "Research" },
  { id: "deepai", name: "DeepAI Chat", company: "DeepAI", url: "https://deepai.com/chat", brand: "deepai", category: "Research" },
  { id: "lmarena", name: "LMArena", company: "LMArena", url: "https://lmarena.ai/", brand: "lmarena", category: "Multi-model" },
  { id: "openrouter", name: "OpenRouter Chat", company: "OpenRouter", url: "https://openrouter.ai/chat", brand: "openrouter", category: "Multi-model" },
  { id: "venice", name: "Venice AI", company: "Venice", url: "https://venice.ai/chat", brand: "venice", category: "Multi-model" },
  { id: "hix", name: "HIX AI", company: "HIX", url: "https://hix.ai/ai-chat", brand: "hix", category: "Multi-model" },
  { id: "monica", name: "Monica", company: "Monica", url: "https://monica.im/home/chat", brand: "monica", category: "Multi-model" },
  { id: "sider", name: "Sider", company: "Sider", url: "https://sider.ai/chat", brand: "sider", category: "Multi-model" },
  { id: "genspark", name: "Genspark AI Chat", company: "Genspark", url: "https://www.genspark.ai/", brand: "genspark", category: "Agent" },
  { id: "character-ai", name: "Character.AI", company: "Character Technologies", url: "https://character.ai/", brand: "characterai", category: "Companion & Character" },
  { id: "replika", name: "Replika", company: "Luka", url: "https://replika.com/app", brand: "replika", category: "Companion & Character" },
  { id: "nomi", name: "Nomi", company: "Nomi", url: "https://nomi.ai/", brand: "nomi", category: "Companion & Character" },
  { id: "kindroid", name: "Kindroid", company: "Kindroid", url: "https://kindroid.ai/", brand: "kindroid", category: "Companion & Character" },
  { id: "polybuzz", name: "PolyBuzz", company: "PolyBuzz", url: "https://www.polybuzz.ai/", brand: "polybuzz", category: "Companion & Character" },
  { id: "chathub", name: "ChatHub", company: "ChatHub", url: "https://app.chathub.gg/", brand: "chathub", category: "Multi-model" },
  { id: "merlin", name: "Merlin AI", company: "Merlin", url: "https://www.getmerlin.in/uk/chat", brand: "merlin", category: "Multi-model" },
  { id: "chatllm", name: "ChatLLM", company: "Abacus.AI", url: "https://chatllm.abacus.ai/", brand: "abacus", category: "Multi-model" },
  { id: "ai-dungeon", name: "AI Dungeon", company: "Latitude", url: "https://aidungeon.com/", brand: "aidungeon", category: "Creative & Story" },
];
function makeTabId() {
  try { return `ext_${crypto.randomUUID().replace(/-/g, "")}`; }
  catch { return `ext_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`; }
}
function validTab(value: unknown): value is BrowserTab {
  if (!value || typeof value !== "object") return false;
  const tab = value as Partial<BrowserTab>;
  return typeof tab.id === "string" && /^ext_[a-zA-Z0-9_-]{8,80}$/.test(tab.id) && typeof tab.providerId === "string" && typeof tab.title === "string";
}

export default function ExternalAiBrowser({ active }: { active: boolean }) {
  const [providers, setProviders] = useState<ExternalProvider[]>(FALLBACK_PROVIDERS);
  const [accounts, setAccounts] = useState<ExternalAccount[]>([]);
  const [activeAccountId, setActiveAccountId] = useState("");
  const [tabsByAccount, setTabsByAccount] = useState<Record<string, BrowserTab[]>>({});
  const [activeTabsByAccount, setActiveTabsByAccount] = useState<Record<string, string | null>>({});
  const [hydrated, setHydrated] = useState(false);
  const [accountDialog, setAccountDialog] = useState<"create" | "rename" | "delete" | null>(null);
  const [accountName, setAccountName] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [deleteTyped, setDeleteTyped] = useState("");
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const DELETE_ACCOUNT_PHRASE = "DELETE ACCOUNT";
  const [tabErrors, setTabErrors] = useState<Record<string, string>>({});
  const setTabError = useCallback((tabId: string, message: string) => setTabErrors((current) => {
    if ((current[tabId] || "") === message) return current;
    const next = { ...current };
    if (message) next[tabId] = message; else delete next[tabId];
    return next;
  }), []);
  const [loadingTabs, setLoadingTabs] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountDropdownOpen, setAccountDropdownOpen] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [home, setHome] = useState(true);
  const [externalFullscreen, setExternalFullscreen] = useState(false);
  const scrollTabsRef = useRef<HTMLDivElement | null>(null);
  const accountDropdownRef = useRef<HTMLDivElement | null>(null);
  const webAreaRef = useRef<HTMLDivElement | null>(null);
  const boundsRafRef = useRef<number | null>(null);
  const openedTabIdsRef = useRef<Set<string>>(new Set());
  const activeTabIdRef = useRef<string | null>(null);
  const accountIdRef = useRef("");
  const nativeContextHandlerRef = useRef<(event: { tabId: string; accountId?: string; x?: number; y?: number; selectionText?: string; linkURL?: string; isEditable?: boolean; canGoBack?: boolean; canGoForward?: boolean }) => void>(() => {});
  const [retryNonce, setRetryNonce] = useState(0);
  const { openMenu } = useContextMenu();
  const { setShortcutsEnabled } = useShortcuts();
  const [pendingCloseId, setPendingCloseId] = useState<string | null>(null);
  const [closingTabs, setClosingTabs] = useState(false);
  const [closeError, setCloseError] = useState("");
  const closingRef = useRef(false);
  const [liveCounts, setLiveCounts] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState("");
  const [helpOverlayOpen, setHelpOverlayOpen] = useState(false);
  const overlayOpen = useDomOverlayOpen(active);
  // Fullscreen is an in-place layout state. Never portal/reparent this subtree:
  // Electron's native WebContentsView is positioned from webAreaRef's DOM rect,
  // and keeping the same node mounted preserves the active page/session and
  // keeps its measured coordinate space stable.
  useEffect(() => {
    if (!active) setExternalFullscreen(false);
  }, [active]);
  useEffect(() => {
    if (!externalFullscreen) return;
    const exitOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setExternalFullscreen(false);
      }
    };
    window.addEventListener("keydown", exitOnEscape);
    const unsubscribe = window.electronAPI?.onExternalAiEscape?.(() => setExternalFullscreen(false));
    return () => {
      window.removeEventListener("keydown", exitOnEscape);
      unsubscribe?.();
    };
  }, [externalFullscreen]);
  useEffect(() => {
    const handleHelpState = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      setHelpOverlayOpen(detail?.open === true);
    };
    window.addEventListener("margyn-help-open", handleHelpState);
    return () => window.removeEventListener("margyn-help-open", handleHelpState);
  }, []);
  // The embedded website is a native layer painted above all HTML: it must be
  // hidden whenever any menu or dialog has to be seen.
  const occluded = overlayOpen || helpOverlayOpen || accountMenuOpen || accountDropdownOpen || !!accountDialog || !!pendingCloseId;
  // Panel-local dialogs (account create/rename/delete and close-all) are confined to the AI area.

  const providerById = useMemo(() => new Map(providers.map((provider) => [provider.id, provider])), [providers]);
  const activeAccount = accounts.find((account) => account.id === activeAccountId) || null;
  const tabs = tabsByAccount[activeAccountId] || [];
  const activeTabId = activeTabsByAccount[activeAccountId] || null;
  const activeTab = !home ? tabs.find((tab) => tab.id === activeTabId) || null : null;
  const pageError = activeTab ? tabErrors[activeTab.id] || "" : "";
  const activeProvider = activeTab ? providerById.get(activeTab.providerId) || null : null;
  const filteredProviders = useMemo(() => {
    const value = search.trim().toLowerCase();
    return value ? providers.filter((provider) => `${provider.name} ${provider.company} ${provider.category}`.toLowerCase().includes(value)) : providers;
  }, [providers, search]);
  const groupedProviders = useMemo(() => ["General", "Research", "Multi-model", "Agent", "Companion & Character", "Creative & Story"].map((category) => ({ category, items: filteredProviders.filter((provider) => provider.category === category) })).filter((group) => group.items.length), [filteredProviders]);
  activeTabIdRef.current = activeTabId;
  accountIdRef.current = activeAccountId;

  // Keep the native BrowserView behind the account picker and close the picker
  // predictably when the user clicks elsewhere or presses Escape.
  useEffect(() => {
    if (!accountDropdownOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!accountDropdownRef.current?.contains(event.target as Node)) setAccountDropdownOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountDropdownOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [accountDropdownOpen]);

  const refreshAccounts = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.externalAiListAccounts) return;
    const [nextProviders, nextAccounts] = await Promise.all([api.externalAiProviders(), api.externalAiListAccounts()]);
    const providerCatalog = Array.isArray(nextProviders) && nextProviders.length ? nextProviders : FALLBACK_PROVIDERS;
    const migrationProviderById = new Map<string, ExternalProvider>(providerCatalog.map((provider): [string, ExternalProvider] => [provider.id, provider]));
    if (Array.isArray(nextProviders) && nextProviders.length) setProviders(nextProviders);
    const safeAccounts = Array.isArray(nextAccounts) ? nextAccounts : [];
    setAccounts(safeAccounts);
    const nextTabs: Record<string, BrowserTab[]> = {};
    const nextActive: Record<string, string | null> = {};
    for (const account of safeAccounts) {
      nextTabs[account.id] = Array.isArray(account.tabs) ? account.tabs.filter(validTab) : [];
      nextActive[account.id] = nextTabs[account.id].some((tab) => tab.id === account.activeTabId) ? account.activeTabId : null;
    }
    // Migrate old renderer-only tab metadata to the matching migrated account.
    // Legacy profiles were retained as separate accounts with their old IDs, so
    // this keeps each old provider's original partition and login untouched.
    let migratedActiveAccountId = "";
    try {
      const old = JSON.parse(localStorage.getItem(OLD_TAB_STORAGE_KEY) || "[]");
      const oldActiveId = localStorage.getItem(OLD_ACTIVE_TAB_STORAGE_KEY) || "";
      if (Array.isArray(old)) {
        let changed = false;
        for (const item of old) {
          if (!item || typeof item !== "object" || !item.profileId || !item.providerId) continue;
          const account = safeAccounts.find((entry) => entry.id === item.profileId);
          if (!account || (item.id && nextTabs[account.id].some((tab) => tab.id === item.id))) continue;
          const tab = { id: String(item.id || makeTabId()), providerId: String(item.providerId), title: String(item.title || migrationProviderById.get(String(item.providerId))?.name || "AI website") };
          if (validTab(tab)) {
            nextTabs[account.id].push(tab); changed = true;
            if (tab.id === oldActiveId) { nextActive[account.id] = tab.id; migratedActiveAccountId = account.id; }
          }
        }
        if (changed) {
          for (const account of safeAccounts) {
            if (nextTabs[account.id].length) await api.externalAiSaveAccountTabs({ accountId: account.id, tabs: nextTabs[account.id], activeTabId: nextActive[account.id] || nextTabs[account.id][0].id });
          }
        }
      }
      localStorage.removeItem(OLD_TAB_STORAGE_KEY);
      localStorage.removeItem(OLD_ACTIVE_TAB_STORAGE_KEY);
    } catch { /* malformed legacy tab metadata is safely ignored */ }
    setTabsByAccount(nextTabs);
    setActiveTabsByAccount(nextActive);
    const activeId = await api.externalAiGetActiveAccount?.();
    const preferredId = migratedActiveAccountId && safeAccounts.some((account) => account.id === migratedActiveAccountId) ? migratedActiveAccountId : activeId;
    const selected: string = safeAccounts.find((account) => account.id === preferredId)?.id || safeAccounts[0]?.id || "";
    setActiveAccountId(selected);
    if (selected) await api.externalAiSetActiveAccount(selected);
    setHome(!nextActive[selected]);
    setHydrated(true);
  }, []);

  useEffect(() => {
    let alive = true;
    const api = window.electronAPI;
    if (!api) { setHydrated(true); return; }
    void refreshAccounts().catch((error) => { if (alive) setAccountError(error instanceof Error ? error.message : "Could not load External AI accounts."); });
    const off = api.onExternalAiEvent((event) => {
      if (!alive) return;
      if (event.type === "context-menu") nativeContextHandlerRef.current(event);
      if (event.type === "loading") { setTabError(event.tabId, ""); setLoadingTabs((current) => new Set(current).add(event.tabId)); }
      if (event.type === "loaded" || event.type === "error") {
        setLoadingTabs((current) => { const next = new Set(current); next.delete(event.tabId); return next; });
        setTabError(event.tabId, event.type === "error" ? event.message || "The AI website could not be loaded." : "");
      }
      if (event.type === "blocked-navigation") setNotice(event.message || "MARGYN blocked a link outside this AI service.");
      if (event.type === "account-storage-cleared" || event.type === "account-tabs-suspended") {
        const tabIds = Array.isArray(event.tabIds) ? event.tabIds : [];
        tabIds.forEach((id: string) => openedTabIdsRef.current.delete(id));
        const currentTabId = activeTabIdRef.current;
        if (currentTabId && event.accountId === accountIdRef.current && tabIds.includes(currentTabId)) setRetryNonce((value) => value + 1);
      }
      if (event.type === "account-deleted") void refreshAccounts();
      if (event.type === "reset") { openedTabIdsRef.current.clear(); void refreshAccounts(); }
    });
    return () => { alive = false; off(); };
  }, [refreshAccounts, setTabError]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // "In memory" counts come from the main process, which owns the live pages.
  useEffect(() => {
    if (!active || !home || !hydrated) return;
    let alive = true;
    void window.electronAPI?.externalAiListAccounts?.().then((list) => {
      if (alive) setLiveCounts(Object.fromEntries(list.map((account) => [account.id, account.liveTabCount || 0])));
    }).catch(() => {});
    return () => { alive = false; };
  }, [active, home, hydrated, closingTabs]);

  const modalOpen = !!pendingCloseId;
  useEffect(() => {
    if (!modalOpen) return;
    setShortcutsEnabled(false); // e.g. Delete must not clear a PDF page behind the dialog
    return () => setShortcutsEnabled(true);
  }, [modalOpen, setShortcutsEnabled]);

  const persistAccountTabs = useCallback((accountId: string, nextTabs: BrowserTab[], nextActive: string | null) => {
    if (!accountId || !window.electronAPI?.externalAiSaveAccountTabs) return;
    void window.electronAPI.externalAiSaveAccountTabs({ accountId, tabs: nextTabs, activeTabId: nextActive }).catch((error) => setAccountError(error instanceof Error ? error.message : "Could not save this account's tabs."));
  }, []);
  const updateAccountTabs = useCallback((accountId: string, nextTabs: BrowserTab[], nextActive: string | null) => {
    setTabsByAccount((current) => ({ ...current, [accountId]: nextTabs }));
    setActiveTabsByAccount((current) => ({ ...current, [accountId]: nextActive }));
    persistAccountTabs(accountId, nextTabs, nextActive);
  }, [persistAccountTabs]);

  const closeMainView = useCallback(async (tabId: string) => {
    openedTabIdsRef.current.delete(tabId);
    try { await window.electronAPI?.externalAiCloseTab(tabId); } catch { /* safe during teardown */ }
  }, []);

  const updateBrowserLayout = useCallback(() => {
    if (boundsRafRef.current !== null) cancelAnimationFrame(boundsRafRef.current);
    boundsRafRef.current = requestAnimationFrame(() => {
      boundsRafRef.current = null;
      const api = window.electronAPI;
      const area = webAreaRef.current;
      if (!api) return;
      if (!active || home || occluded || !activeTab || !area) {
        void api.externalAiSetLayout({ tabId: null, bounds: null, visible: false }).catch(() => {});
        return;
      }
      const rect = area.getBoundingClientRect();
      // Leave a bottom strip for AI status toasts (export/import). Native
      // BrowserViews paint above HTML, so the toast lives in this gap and the
      // open website stays visible instead of being blanked out.
      const toastEl = document.querySelector("[data-ai-status-toast]") as HTMLElement | null;
      const toastReserve = toastEl
        ? Math.min(72, Math.max(40, Math.ceil(toastEl.getBoundingClientRect().height) + 16))
        : 0;
      const height = Math.max(80, Math.round(rect.height) - toastReserve);
      void api.externalAiSetLayout({
        tabId: activeTab.id,
        bounds: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height,
        },
        visible: true,
      }).catch(() => {});
    });
  }, [active, home, occluded, activeTab?.id]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("margyn-external-ai-fullscreen", { detail: { active: externalFullscreen } }));
    // Double rAF so the expanded panel and web-area geometry settle before measuring native BrowserView bounds.
    let frame2 = 0;
    const frame1 = requestAnimationFrame(() => {
      frame2 = requestAnimationFrame(updateBrowserLayout);
    });
    return () => {
      cancelAnimationFrame(frame1);
      if (frame2) cancelAnimationFrame(frame2);
    };
  }, [externalFullscreen, updateBrowserLayout]);

  useEffect(() => {
    if (!hydrated || !active || !activeAccountId || !activeTab) { updateBrowserLayout(); return; }
    const key = activeTab.id;
    if (!openedTabIdsRef.current.has(key)) {
      openedTabIdsRef.current.add(key);
      void window.electronAPI?.externalAiOpenTab({ tabId: key, providerId: activeTab.providerId, accountId: activeAccountId, url: activeTab.url })
        .then(() => updateBrowserLayout())
        .catch((error) => { openedTabIdsRef.current.delete(key); setTabError(key, error instanceof Error ? error.message : "Could not open this AI website."); });
    } else updateBrowserLayout();
  }, [active, hydrated, activeAccountId, activeTab?.id, retryNonce, updateBrowserLayout]);

  useEffect(() => {
    if (!active) { void window.electronAPI?.externalAiSetLayout({ tabId: null, bounds: null, visible: false }).catch(() => {}); return; }
    const area = webAreaRef.current;
    if (!area) return;
    const observer = new ResizeObserver(updateBrowserLayout);
    observer.observe(area);
    // Re-layout when a status toast mounts/unmounts so the website only shrinks
    // while the message is visible, then expands again.
    const toastObserver = new MutationObserver(updateBrowserLayout);
    const modalRoot = document.querySelector("[data-ai-modal-root]") || document.querySelector("aside.mg-ai");
    if (modalRoot) toastObserver.observe(modalRoot, { childList: true, subtree: true });
    window.addEventListener("resize", updateBrowserLayout);
    window.addEventListener("scroll", updateBrowserLayout, true);
    updateBrowserLayout();
    return () => {
      observer.disconnect();
      toastObserver.disconnect();
      window.removeEventListener("resize", updateBrowserLayout);
      window.removeEventListener("scroll", updateBrowserLayout, true);
      if (boundsRafRef.current !== null) cancelAnimationFrame(boundsRafRef.current);
    };
  }, [active, updateBrowserLayout]);

  useEffect(() => () => {
    if (boundsRafRef.current !== null) cancelAnimationFrame(boundsRafRef.current);
    void window.electronAPI?.externalAiSetLayout({ tabId: null, bounds: null, visible: false }).catch(() => {});
  }, []);

  const activateAccount = async (id: string) => {
    setAccountDropdownOpen(false);
    if (!id || id === activeAccountId) return;
    await window.electronAPI?.externalAiSetLayout({ tabId: null, bounds: null, visible: false });
    await window.electronAPI?.externalAiSetActiveAccount(id);
    setActiveAccountId(id); setHome(!activeTabsByAccount[id]); setAccountMenuOpen(false);
  };
  const goHome = () => { setHome(true); void window.electronAPI?.externalAiSetLayout({ tabId: null, bounds: null, visible: false }).catch(() => {}); };
  const activateTab = (tab: BrowserTab) => { setHome(false); setActiveTabsByAccount((current) => ({ ...current, [activeAccountId]: tab.id })); persistAccountTabs(activeAccountId, tabs, tab.id); };
  const openProvider = (provider: ExternalProvider) => {
    if (!activeAccount) { setAccountError("Create or select an External AI account first."); return; }
    const tab: BrowserTab = { id: makeTabId(), providerId: provider.id, title: provider.name };
    const next = [...tabs, tab]; updateAccountTabs(activeAccountId, next, tab.id); setHome(false);  };
  const removeTabs = (ids: string[]) => {
    if (!ids.length) return;
    const idSet = new Set(ids);
    const next = tabs.filter((entry) => !idSet.has(entry.id));
    ids.forEach((id) => void closeMainView(id));
    const nextActive = activeTabId && !idSet.has(activeTabId) ? activeTabId : (next[next.length - 1]?.id || null);
    updateAccountTabs(activeAccountId, next, nextActive);
    if (!nextActive) setHome(true);
  };
  const closeTab = (tab: BrowserTab) => removeTabs([tab.id]);
  const openTabMenu = (event: React.MouseEvent, tab: BrowserTab) => {
    event.preventDefault(); event.stopPropagation();
    const index = tabs.findIndex((entry) => entry.id === tab.id);
    const rightIds = tabs.slice(index + 1).map((entry) => entry.id);
    const otherIds = tabs.filter((entry) => entry.id !== tab.id).map((entry) => entry.id);
    openMenu(event.clientX, event.clientY, [
      { label: "Close tab", icon: X, onClick: () => closeTab(tab) },
      { label: "Close other tabs", icon: Globe2, disabled: otherIds.length === 0, onClick: () => removeTabs(otherIds) },
      { label: "Close tabs to the right", icon: ArrowRight, disabled: rightIds.length === 0, onClick: () => removeTabs(rightIds) },
      { separator: true },
      { label: "Close all tabs", icon: Trash2, danger: true, onClick: () => requestCloseAll(activeAccountId) },
    ]);
  };
  // Native External AI pages cannot display HTML overlays above themselves.
  // The main process temporarily hides the active WebContentsView, then this
  // handler opens MARGYN's own theme-aware context menu at the original pointer.
  nativeContextHandlerRef.current = (event) => {
    const api = window.electronAPI;
    const tab = tabs.find((entry) => entry.id === event.tabId);
    if (!api || !tab || !active || event.tabId !== activeTabIdRef.current || event.accountId !== accountIdRef.current) {
      void api?.externalAiDismissContextMenu?.(event.tabId).catch(() => {});
      return;
    }
    const runNativeAction = (action: "back" | "forward" | "reload" | "undo" | "redo" | "cut" | "copy" | "paste" | "select-all" | "copy-selection" | "copy-link") => {
      if (!api.externalAiContextAction) return;
      void api.externalAiContextAction({
        tabId: event.tabId,
        action,
        selectedText: action === "copy-selection" ? event.selectionText : undefined,
        linkURL: action === "copy-link" ? event.linkURL : undefined,
      })
        .catch((error) => setNotice(error instanceof Error ? error.message : "The browser action could not be completed."));
    };
    const duplicateCurrentTab = async () => {
      let url: string | undefined;
      try { url = (await api.externalAiGetTabUrl?.(tab.id)) || undefined; } catch { /* fall back to the provider home page */ }
      const clone: BrowserTab = { id: makeTabId(), providerId: tab.providerId, title: `${tab.title} (copy)`, ...(url ? { url } : {}) };
      const next = [...tabs, clone];
      updateAccountTabs(activeAccountId, next, clone.id);
      setHome(false);
    };
    const openLinkInNewTab = () => {
      const url = String(event.linkURL || "");
      if (!url || !api.externalAiOpenTab) return;
      // The Main process validates the URL against this provider's HTTPS
      // allow-list before creating the new native WebContentsView.
      const linkedTab: BrowserTab = { id: makeTabId(), providerId: tab.providerId, title: "Linked page", url };
      updateAccountTabs(activeAccountId, [...tabs, linkedTab], linkedTab.id);
      setHome(false);
    };
    const items = [
      { label: "Back", icon: ArrowLeft, disabled: !event.canGoBack, onClick: () => runNativeAction("back") },
      { label: "Forward", icon: ArrowRight, disabled: !event.canGoForward, onClick: () => runNativeAction("forward") },
      { label: "Reload page", icon: RefreshCw, onClick: () => runNativeAction("reload") },
      { separator: true },
      ...(event.isEditable ? [
        { label: "Undo", onClick: () => runNativeAction("undo") },
        { label: "Redo", onClick: () => runNativeAction("redo") },
        { separator: true },
        { label: "Cut", onClick: () => runNativeAction("cut") },
        { label: "Copy", icon: Copy, onClick: () => runNativeAction("copy") },
        { label: "Paste", onClick: () => runNativeAction("paste") },
        { label: "Select all", onClick: () => runNativeAction("select-all") },
        { separator: true },
      ] : [
        { label: "Copy selected text", icon: Copy, disabled: !event.selectionText, onClick: () => runNativeAction("copy-selection") },
        ...(event.linkURL ? [
          { label: "Open link in new tab", icon: Plus, onClick: openLinkInNewTab },
          { label: "Copy link address", icon: Copy, onClick: () => runNativeAction("copy-link") },
        ] : []),
        { separator: true },
      ]),
      { label: "Duplicate tab", icon: Plus, onClick: duplicateCurrentTab },
      { separator: true },
      { label: "Close tab", icon: X, danger: true, onClick: () => closeTab(tab) },
    ];
    openMenu(
      Math.max(8, Math.min(window.innerWidth - 12, Number(event.x) || 0)),
      Math.max(8, Math.min(window.innerHeight - 12, Number(event.y) || 0)),
      items,
      () => { void api.externalAiDismissContextMenu?.(event.tabId).catch(() => {}); },
    );
  };
  const requestCloseAll = (accountId: string) => { setCloseError(""); setPendingCloseId(accountId); };
  const cancelCloseAll = () => { if (!closingRef.current) setPendingCloseId(null); };
  const confirmCloseAll = async () => {
    const accountId = pendingCloseId;
    const api = window.electronAPI;
    if (!accountId || !api || closingRef.current) return;
    closingRef.current = true; setClosingTabs(true); setCloseError("");
    try {
      const result = await api.externalAiCloseAllTabs(accountId);
      result.tabIds.forEach((id) => openedTabIdsRef.current.delete(id));
      setLoadingTabs((current) => new Set([...current].filter((id) => !result.tabIds.includes(id))));
      setTabsByAccount((current) => ({ ...current, [accountId]: [] }));
      setActiveTabsByAccount((current) => ({ ...current, [accountId]: null }));
      if (accountId === accountIdRef.current) { setHome(true); }
      setPendingCloseId(null);
    } catch (error) {
      setCloseError(error instanceof Error ? error.message : "Could not close this account's tabs.");
    } finally { closingRef.current = false; setClosingTabs(false); }
  };
  const openAccountFromHome = async (accountId: string) => {
    const tabId = activeTabsByAccount[accountId];
    if (accountId !== activeAccountId) await activateAccount(accountId);
    if (tabId) setHome(false);
  };
  const reorderTabs = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= tabs.length || to >= tabs.length) return;
    const next = [...tabs]; const [moved] = next.splice(from, 1); next.splice(to, 0, moved); updateAccountTabs(activeAccountId, next, activeTabId);
  };

  const submitAccountDialog = async () => {
    const name = accountName.trim();
    if (!name) { setAccountError("Enter an account name."); return; }
    setAccountBusy(true); setAccountError("");
    try {
      if (accountDialog === "create") {
        const created = await window.electronAPI?.externalAiCreateAccount({ name });
        if (created) {
          const account = { ...created, tabs: [] } as ExternalAccount;
          setAccounts((current) => [...current, account]);
          setTabsByAccount((current) => ({ ...current, [account.id]: [] }));
          setActiveTabsByAccount((current) => ({ ...current, [account.id]: null }));
          setActiveAccountId(account.id); setHome(true);
        }
      } else if (accountDialog === "rename" && activeAccount) {
        const updated = await window.electronAPI?.externalAiRenameAccount({ accountId: activeAccount.id, name });
        if (updated) setAccounts((current) => current.map((account) => account.id === activeAccount.id ? { ...account, name: updated.name } : account));
      }
      setAccountDialog(null); setAccountName("");
    } catch (error) { setAccountError(error instanceof Error ? error.message : "Could not save this account."); }
    finally { setAccountBusy(false); }
  };
  const requestDeleteAccount = (account?: ExternalAccount | null) => {
    const target = account || activeAccount;
    if (!target) return;
    setPendingDeleteId(target.id);
    setDeleteTyped("");
    setAccountError("");
    setAccountMenuOpen(false);
    setAccountDialog("delete");
  };
  const confirmDeleteAccount = async () => {
    const targetId = pendingDeleteId;
    const target = accounts.find((entry) => entry.id === targetId) || activeAccount;
    if (!target || deleteTyped !== DELETE_ACCOUNT_PHRASE || accountBusy) return;
    setAccountBusy(true); setAccountError("");
    try {
      // The main process owns the account's WebContents and popups; deletion
      // closes and flushes them atomically before clearing that partition.
      await window.electronAPI?.externalAiDeleteAccount(target.id);
      openedTabIdsRef.current.clear();
      const next = accounts.filter((account) => account.id !== target.id);
      setAccounts(next);
      setTabsByAccount((current) => { const copy = { ...current }; delete copy[target.id]; return copy; });
      setActiveTabsByAccount((current) => { const copy = { ...current }; delete copy[target.id]; return copy; });
      const nextId = next[0]?.id || "";
      if (nextId) { setActiveAccountId(nextId); await window.electronAPI?.externalAiSetActiveAccount(nextId); setHome(!(tabsByAccount[nextId]?.length)); }
      else { setActiveAccountId(""); setHome(true); }
      setAccountDialog(null); setDeleteTyped(""); setPendingDeleteId(null); setAccountMenuOpen(false);
    } catch (error) { setAccountError(error instanceof Error ? error.message : "Could not delete this account."); }
    finally { setAccountBusy(false); }
  };
  const openAccountMenu = (event: React.MouseEvent, account: ExternalAccount) => {
    event.preventDefault(); event.stopPropagation();
    setAccountDropdownOpen(false);
    openMenu(event.clientX, event.clientY, [
      { label: "Rename account", icon: Pencil, onClick: () => { void activateAccount(account.id).then(() => { setAccountName(account.name); setAccountError(""); setAccountDialog("rename"); }); } },
      { label: "Delete account", icon: Trash2, danger: true, onClick: () => requestDeleteAccount(account) },
    ]);
  };
  const pendingDeleteAccount = accounts.find((entry) => entry.id === pendingDeleteId) || null;

  const retryActiveTab = () => {
    if (!activeTab) return;
    const id = activeTab.id;
    setTabError(id, ""); setLoadingTabs((current) => new Set(current).add(id));
    void closeMainView(id).then(() => { openedTabIdsRef.current.delete(id); setRetryNonce((value) => value + 1); });
  };

  if (!hydrated) return <div className="h-full w-full bg-[var(--mg-bg)]" />;
  const isLoading = !!activeTab && loadingTabs.has(activeTab.id);

  const browserRoot = (
    <section className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[var(--mg-bg)] text-[var(--mg-text)]">
      <div className="relative z-20 flex h-11 min-h-[44px] items-center gap-2 border-b border-[var(--mg-border)] bg-[var(--mg-surface)] px-2.5">
        <button type="button" onClick={goHome} aria-label="External AI Home" aria-pressed={home}
          className={cx("flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[10px] font-semibold transition-colors", home ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/.13)] text-[var(--mg-accent)]" : "border-transparent text-[var(--mg-muted)] hover:border-[var(--mg-border)] hover:bg-[var(--mg-surface-2)]")}>
          <Home size={13} />Home
        </button>

        <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-[var(--mg-border)]" />

        <div ref={accountDropdownRef} className="relative shrink-0">
          <button type="button" onClick={() => { setAccountDropdownOpen((value) => !value); setAccountMenuOpen(false); }}
            aria-label="Choose account" aria-haspopup="menu" aria-expanded={accountDropdownOpen}
            className={cx("flex h-8 max-w-[190px] items-center gap-2 rounded-lg border px-2.5 text-[10px] font-semibold transition-colors", accountDropdownOpen ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/.10)] text-[var(--mg-text)]" : "border-transparent text-[var(--mg-text)] hover:border-[var(--mg-border)] hover:bg-[var(--mg-surface-2)]")}>
            <span className="max-w-[150px] truncate">{activeAccount?.name || "Accounts"}</span>
            <ChevronDown size={12} className={cx("shrink-0 text-[var(--mg-muted)] transition-transform", accountDropdownOpen && "rotate-180")} />
          </button>
          {accountDropdownOpen && <div role="menu" aria-label="Select External AI account"
            className="absolute start-0 top-10 z-[1300] w-60 max-h-[min(70vh,360px)] overflow-y-auto rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-1.5 shadow-2xl">
            {accounts.length ? accounts.map((account) => {
              const selected = account.id === activeAccountId;
              const accountTabCount = (tabsByAccount[account.id] || []).length;
              return <button key={account.id} type="button" role="menuitemradio" aria-checked={selected}
                onClick={() => void activateAccount(account.id)} onContextMenu={(event) => openAccountMenu(event, account)}
                className={cx("flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] transition-colors", selected ? "bg-[var(--mg-surface-2)] text-[var(--mg-text)]" : "text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]")}>
                <span className="min-w-0 flex-1 truncate font-medium">{account.name}</span>
                <span className="shrink-0 text-[9px] text-[var(--mg-dim)]">{accountTabCount} {accountTabCount === 1 ? "tab" : "tabs"}</span>
                {selected && <Check size={14} className="shrink-0 text-emerald-500" />}
              </button>;
            }) : <div className="px-3 py-3 text-center">
              <p className="text-[11px] font-medium text-[var(--mg-text)]">No accounts yet</p>
              <p className="mt-1 text-[10px] text-[var(--mg-muted)]">Create an account to keep your AI websites separate.</p>
              <button type="button" onClick={() => { setAccountDropdownOpen(false); setAccountName("Personal"); setAccountDialog("create"); setAccountError(""); }}
                className="mt-2 inline-flex items-center gap-1 rounded-lg bg-[var(--mg-accent)] px-2.5 py-1.5 text-[10px] font-semibold text-[var(--nm-accent-ink)]"><Plus size={12} />Create account</button>
            </div>}
          </div>}
        </div>

        <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-[var(--mg-border)]" />

        <div ref={scrollTabsRef} aria-label="Open AI websites" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-x-contain">
          {tabs.map((tab, index) => {
            const provider = providerById.get(tab.providerId); const selected = !home && tab.id === activeTabId;
            return <div key={tab.id} draggable onContextMenu={(event) => openTabMenu(event, tab)} onDragStart={(event) => { setDraggedIndex(index); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", String(index)); }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); reorderTabs(draggedIndex ?? Number(event.dataTransfer.getData("text/plain")), index); setDraggedIndex(null); }} onDragEnd={() => setDraggedIndex(null)}
              className={cx("group flex h-8 max-w-[170px] min-w-[92px] shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[10px] transition", selected ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/.12)] text-[var(--mg-text)]" : "border-transparent text-[var(--mg-muted)] hover:border-[var(--mg-border)] hover:bg-[var(--mg-surface-2)]", draggedIndex === index && "opacity-40")}>
              <button type="button" onClick={() => activateTab(tab)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left"><BrandIcon providerId={provider?.brand || tab.providerId} size={16} /><span className="truncate">{tab.title}</span>{loadingTabs.has(tab.id) && <span className="h-2 w-2 animate-spin rounded-full border border-current border-t-transparent" />}</button>
              <button type="button" onClick={() => closeTab(tab)} aria-label={`Close ${tab.title}`} className="rounded p-0.5 text-[var(--mg-dim)] opacity-0 hover:bg-rose-500/10 hover:text-rose-400 group-hover:opacity-100 focus:opacity-100"><X size={11} /></button>
            </div>;
          })}
        </div>

        {notice && <span role="status" title={notice} className="hidden max-w-[140px] shrink-0 truncate text-[9px] text-amber-400 sm:inline">{notice}</span>}

        <button type="button" onClick={() => { setAccountDropdownOpen(false); setAccountName(`Account ${accounts.length + 1}`); setAccountDialog("create"); setAccountError(""); }} disabled={accountBusy}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-dashed border-[var(--mg-accent)]/60 px-2.5 text-[10px] font-semibold text-[var(--mg-accent)] transition-colors hover:bg-[rgb(var(--nm-accent)/.09)] disabled:opacity-50"><Plus size={13} />Add account</button>

        {activeAccount && <div className="relative shrink-0">
          <button type="button" onClick={() => { setAccountMenuOpen((value) => !value); setAccountDropdownOpen(false); }} aria-label="Account actions" aria-expanded={accountMenuOpen}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--mg-border)] text-[var(--mg-muted)] transition-colors hover:bg-[var(--mg-surface-2)]"><ChevronDown size={14} /></button>
          {accountMenuOpen && <div className="absolute end-0 top-10 z-[1300] w-44 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-1.5 shadow-2xl">
            <button type="button" onClick={() => { setAccountName(activeAccount.name); setAccountDialog("rename"); setAccountMenuOpen(false); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] hover:bg-[var(--mg-surface-2)]"><Pencil size={13} />Rename account</button>
            <button type="button" onClick={() => requestDeleteAccount(activeAccount)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] text-rose-400 hover:bg-rose-500/10"><Trash2 size={13} />Delete account</button>
          </div>}
        </div>}
        <button type="button" onClick={() => setExternalFullscreen((value) => !value)} aria-label={externalFullscreen ? "Exit External AI fullscreen" : "Enter External AI fullscreen"} aria-pressed={externalFullscreen}
          title={externalFullscreen ? "Exit fullscreen (Esc)" : "Fullscreen"}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--mg-border)] text-[var(--mg-muted)] transition-colors hover:border-[var(--mg-accent)] hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]">
          {externalFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {!home && activeTab && activeProvider ? <>
          <div ref={webAreaRef} className={cx("absolute overflow-hidden bg-[var(--mg-bg)]", externalFullscreen ? "inset-0" : "inset-y-0 start-3 end-0")} />
          {isLoading && <ExternalAiLoading key={activeTab.id} name={activeProvider.name} brand={activeProvider.brand} host={new URL(activeProvider.url).hostname} account={activeAccount?.name || ""} onRetry={retryActiveTab} onOpenExternal={() => void window.electronAPI?.aiOpenSource(activeProvider.url)} />}
          {pageError && <div className="absolute inset-x-3 bottom-3 z-10 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-[var(--mg-surface)]/95 px-3 py-2.5 text-[10px] text-[var(--mg-muted)] shadow-lg">
            <CircleHelp size={15} className="shrink-0 text-amber-400" /><span className="min-w-0 flex-1">{pageError}</span>
            <button type="button" onClick={retryActiveTab} className="flex shrink-0 items-center gap-1 rounded-lg border border-[var(--mg-border)] px-2 py-1.5 text-[var(--mg-text)]"><RefreshCw size={11} />Retry</button>
            <button type="button" onClick={() => void window.electronAPI?.aiOpenSource(activeProvider.url)} title="Open official website in your system browser (separate session; account cookies are not shared)" aria-label="Open official website externally in a separate browser" className="rounded-lg p-1.5 text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)]"><ExternalLink size={13} /></button>
          </div>}
        </> : <div className="h-full overflow-y-auto px-3 py-4">
          <div className="mx-auto max-w-[800px]">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div><div className="text-[16px] font-bold tracking-tight">External AI workspace</div><p className="mt-1 text-[10px] leading-5 text-[var(--mg-muted)]">{activeAccount ? `Choose an AI website to open inside ${activeAccount.name}.` : "Create an account to begin your private AI workspace."} Every account has one independent browser profile shared by all websites opened inside it.</p></div>
              <div className="hidden h-10 w-10 items-center justify-center rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] text-[var(--mg-accent)] sm:flex"><Globe2 size={19} /></div>
            </div>
            {accounts.length > 0 && <ul aria-label="External AI accounts" className="mb-4 flex flex-col gap-2">
              {accounts.map((account) => {
                const accountTabs = tabsByAccount[account.id] || [];
                const count = accountTabs.length;
                const live = liveCounts[account.id] || 0;
                const status = accountTabs.some((tab) => loadingTabs.has(tab.id)) ? "Loading" : live > 0 ? `${live} in memory` : count > 0 ? "Not loaded yet" : "Idle";
                return <li key={account.id} className={cx("flex items-center gap-2 rounded-xl border bg-[var(--mg-surface)] px-3 py-2.5", account.id === activeAccountId ? "border-[var(--mg-accent)]" : "border-[var(--mg-border)]")}>
                  <div className="min-w-0 flex-1">
                    <div dir="auto" className="truncate text-[12px] font-semibold">{account.name}</div>
                    <div className="mt-0.5 text-[9px] text-[var(--mg-muted)]">{count} open {count === 1 ? "tab" : "tabs"} · {status}{account.id === activeAccountId ? " · Selected" : ""}</div>
                  </div>
                  <button type="button" onClick={() => void openAccountFromHome(account.id)} className="rounded-lg border border-[var(--mg-border)] px-2.5 py-1.5 text-[10px] font-semibold hover:border-[var(--mg-accent)]">{count > 0 ? "Resume" : "Select"}</button>
                  <button type="button" onClick={() => requestCloseAll(account.id)} disabled={count === 0 || closingTabs} className="rounded-lg border border-[var(--mg-border)] px-2.5 py-1.5 text-[10px] font-semibold text-rose-400 hover:bg-rose-500/10 disabled:opacity-40">Close all tabs</button>
                </li>;
              })}
            </ul>}
            {!activeAccount ? <div className="rounded-2xl border border-dashed border-[var(--mg-border)] bg-[var(--mg-surface)] p-6 text-center"><ShieldCheck size={25} className="mx-auto mb-2 text-[var(--mg-accent)]" /><div className="text-[12px] font-semibold">Create your first External AI account</div><p className="mx-auto mt-1 max-w-[320px] text-[10px] leading-5 text-[var(--mg-muted)]">Each account keeps its own sign-ins, cookies, tokens, and website storage. Other accounts cannot access them.</p><button type="button" onClick={() => { setAccountName("Personal"); setAccountDialog("create"); }} className="mt-3 rounded-lg bg-[var(--mg-accent)] px-4 py-2 text-[11px] font-semibold text-[var(--nm-accent-ink)]"><Plus size={13} className="mr-1 inline" />Create account</button></div> : <>
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] px-3 py-2.5 focus-within:border-[var(--mg-accent)]"><Globe2 size={14} className="shrink-0 text-[var(--mg-muted)]" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find an AI website…" className="mg-ai-inline-search min-w-0 flex-1 bg-transparent text-[12px] text-[var(--mg-text)] outline-none placeholder:text-[var(--mg-dim)]" />{search && <button type="button" onClick={() => setSearch("")} className="text-[var(--mg-dim)] hover:text-[var(--mg-text)]"><X size={13} /></button>}</div>
              {groupedProviders.map((group) => <div key={group.category} className="mb-4"><div className="mb-2 px-0.5 text-[9px] font-bold uppercase tracking-[.16em] text-[var(--mg-muted)]">{group.category}</div><div className="grid grid-cols-2 gap-2 xl:grid-cols-3">{group.items.map((provider) => <button key={provider.id} type="button" onClick={() => openProvider(provider)} className="group flex min-h-[76px] min-w-0 items-center gap-2.5 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-2.5 text-left transition-colors hover:border-[var(--mg-accent)] hover:bg-[var(--mg-surface-2)]"><BrandIcon providerId={provider.brand} size={34} /><span className="min-w-0 flex-1"><span className="block truncate text-[12px] font-semibold">{provider.name}</span><span className="mt-0.5 block truncate text-[9px] text-[var(--mg-muted)]">{provider.company}</span></span><ExternalLink size={12} className="shrink-0 text-[var(--mg-dim)] opacity-0 transition group-hover:opacity-100" /></button>)}</div></div>)}
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)]/70 p-3 text-[10px] leading-5 text-[var(--mg-muted)]"><ShieldCheck size={15} className="mt-0.5 shrink-0 text-[var(--mg-accent)]" /><span>All websites opened in this account share this account's browser session. Different External AI accounts use different persistent Chromium partitions, so Gmail, Outlook, cookies, tokens, local storage, and logins remain separate. This is unrelated to MARGYN's internal API Providers.</span></div>
            </>}
          </div>
        </div>}
      </div>

      {accountError && <div role="status" className="absolute bottom-2 start-3 z-40 max-w-[90%] rounded-lg border border-rose-500/30 bg-[var(--mg-surface)] px-3 py-2 text-[10px] text-rose-400 shadow-lg">{accountError}</div>}
      {(accountDialog === "create" || accountDialog === "rename") && (
        <AiModalLayer onClose={accountBusy ? undefined : () => setAccountDialog(null)} closeOnBackdrop={!accountBusy}>
          <div role="dialog" aria-modal="true" aria-label={accountDialog === "create" ? "Create External AI account" : "Rename External AI account"} className="w-full max-w-[min(100%,22rem)] rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-4 shadow-2xl">
            <div className="mb-3 flex items-center gap-2"><ShieldCheck size={18} className="text-[var(--mg-accent)]" /><div className="min-w-0 flex-1"><div className="text-[13px] font-bold">{accountDialog === "create" ? "Create account" : "Rename account"}</div><p className="mt-0.5 text-[10px] text-[var(--mg-muted)]">A private browser workspace for all your AI websites.</p></div><button type="button" onClick={() => setAccountDialog(null)} disabled={accountBusy} className="rounded-lg p-1.5 text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)]"><X size={14} /></button></div>
            <label className="mb-1.5 block text-[10px] font-semibold text-[var(--mg-muted)]">Account name</label><input autoFocus value={accountName} maxLength={56} onChange={(event) => setAccountName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void submitAccountDialog(); }} placeholder="e.g. Personal, Work, Outlook" className="h-10 w-full rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] px-3 text-[12px] outline-none focus:border-[var(--mg-accent)]" />
            {accountError && <p className="mt-2 text-[10px] text-rose-400">{accountError}</p>}
            <div className="mt-3 flex gap-2"><button type="button" onClick={() => setAccountDialog(null)} disabled={accountBusy} className="flex-1 rounded-xl border border-[var(--mg-border)] px-3 py-2 text-[11px] text-[var(--mg-muted)]">Cancel</button><button type="button" onClick={() => void submitAccountDialog()} disabled={accountBusy || !accountName.trim()} className="flex-1 rounded-xl bg-[var(--mg-accent)] px-3 py-2 text-[11px] font-semibold text-[var(--nm-accent-ink)] disabled:opacity-40">{accountBusy ? "Saving…" : accountDialog === "create" ? "Create & activate" : "Save name"}</button></div>
          </div>
        </AiModalLayer>
      )}
      {accountDialog === "delete" && pendingDeleteAccount && (
        <AiModalLayer onClose={accountBusy ? undefined : () => { setAccountDialog(null); setDeleteTyped(""); setPendingDeleteId(null); }} closeOnBackdrop={!accountBusy}>
          <div role="dialog" aria-modal="true" aria-labelledby="mg-delete-account-title" className="w-full max-w-[min(100%,24rem)] rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-4 shadow-2xl">
            <div className="mb-3 flex items-start gap-2">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 text-rose-400"><Trash2 size={16} /></span>
              <div className="min-w-0 flex-1">
                <div id="mg-delete-account-title" className="text-[13px] font-bold">Delete External AI account?</div>
                <p className="mt-1 text-[11px] leading-5 text-[var(--mg-muted)]">Delete <bdi className="font-semibold text-[var(--mg-text)]">{pendingDeleteAccount.name}</bdi>? Its saved cookies, tokens, local storage, and all website data will be permanently erased. Other accounts will remain untouched.</p>
              </div>
              <button type="button" onClick={() => { if (!accountBusy) { setAccountDialog(null); setDeleteTyped(""); setPendingDeleteId(null); } }} disabled={accountBusy} className="rounded-lg p-1.5 text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)]"><X size={14} /></button>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="mg-delete-account-phrase" className="block text-[10px] font-semibold uppercase tracking-[.12em] text-[var(--mg-muted)]">Type this exact phrase to confirm</label>
              <div className="rounded-lg border border-[var(--mg-border)] bg-[var(--mg-bg)] px-3 py-2 font-mono text-[12px] font-bold tracking-wide text-[var(--mg-text)] select-all">{DELETE_ACCOUNT_PHRASE}</div>
              <input id="mg-delete-account-phrase" autoFocus autoComplete="off" spellCheck={false} value={deleteTyped} onChange={(event) => setDeleteTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && deleteTyped === DELETE_ACCOUNT_PHRASE && !accountBusy) void confirmDeleteAccount(); if (event.key === "Escape" && !accountBusy) { setAccountDialog(null); setDeleteTyped(""); setPendingDeleteId(null); } }} placeholder={DELETE_ACCOUNT_PHRASE} className="h-10 w-full rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] px-3 font-mono text-[12px] tracking-wide outline-none focus:border-[var(--mg-accent)]" disabled={accountBusy} />
              <p className={cx("text-[10px]", deleteTyped === DELETE_ACCOUNT_PHRASE ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--mg-muted)]")}>{deleteTyped === DELETE_ACCOUNT_PHRASE ? "Confirmation phrase matches." : "The action stays locked until the exact phrase matches."}</p>
            </div>
            {accountError && <p role="alert" className="mt-2 text-[10px] text-rose-400">{accountError}</p>}
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => { if (!accountBusy) { setAccountDialog(null); setDeleteTyped(""); setPendingDeleteId(null); } }} disabled={accountBusy} className="flex-1 rounded-xl border border-[var(--mg-border)] px-3 py-2 text-[11px] text-[var(--mg-muted)]">Cancel</button>
              <button type="button" onClick={() => void confirmDeleteAccount()} disabled={accountBusy || deleteTyped !== DELETE_ACCOUNT_PHRASE} className="flex-1 rounded-xl bg-rose-600 px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-40">{accountBusy ? "Deleting…" : "Delete account"}</button>
            </div>
          </div>
        </AiModalLayer>
      )}
      {pendingCloseId && (() => {
        const account = accounts.find((entry) => entry.id === pendingCloseId);
        const count = (tabsByAccount[pendingCloseId] || []).length;
        return (
          <AiModalLayer onClose={closingTabs ? undefined : cancelCloseAll} closeOnBackdrop={!closingTabs}>
            <div role="dialog" aria-modal="true" aria-labelledby="mg-close-tabs-title" className="w-full max-w-[min(100%,22rem)] rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-4 text-[var(--mg-text)] shadow-2xl">
              <div id="mg-close-tabs-title" className="text-[13px] font-bold">Close all tabs?</div>
              <p className="mt-2 text-[11px] leading-5 text-[var(--mg-muted)]">Close {count} {count === 1 ? "tab" : "tabs"} in <bdi className="font-semibold text-[var(--mg-text)]">{account?.name}</bdi>. Sign-ins, cookies and website data are kept. Unsent text or a reply still being generated in these tabs may be lost.</p>
              {closeError && <p role="alert" className="mt-2 text-[10px] text-rose-400">{closeError}</p>}
              <div className="mt-3 flex gap-2">
                <button type="button" autoFocus onClick={cancelCloseAll} disabled={closingTabs} className="flex-1 rounded-xl border border-[var(--mg-border)] px-3 py-2 text-[11px] text-[var(--mg-muted)]">Cancel</button>
                <button type="button" onClick={() => void confirmCloseAll()} disabled={closingTabs} className="flex-1 rounded-xl bg-rose-600 px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-40">{closingTabs ? "Closing…" : "Close tabs"}</button>
              </div>
            </div>
          </AiModalLayer>
        );
      })()}
    </section>
  );

  return browserRoot;
}
