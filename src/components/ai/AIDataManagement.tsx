"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle, Cloud, Database, FileStack, HardDrive, History,
  LoaderCircle, LockKeyhole, RefreshCw, ShieldAlert, Trash2, BrainCircuit,
} from "lucide-react";
import { useAi } from "./aiContext";
import { AiModalLayer, Btn, Input, cx } from "./ui";
import * as aiStore from "@/db/ai";
import * as coreStore from "@/db";

type CategorySpec = { id: string; title: string; description: string; confirm: string };
type CloudItem = { id: string; keyId: string; keyName: string; name: string; detail: string; createdAt: number | null; purpose: string };
type CloudAccount = { keyId: string; keyName: string; categories: Record<string, CloudItem[]>; categoryStatus?: Record<string, boolean>; complete: boolean; errors: string[] };
type CloudInventory = {
  providerId: string;
  providerName: string;
  supported: boolean;
  categories: CategorySpec[];
  scopeNote: string;
  model: string;
  scannedAt: number;
  complete: boolean;
  accounts: CloudAccount[];
  categoryComplete?: Record<string, boolean>;
  categoryErrors?: Record<string, string[]>;
  counts: Record<string, number>;
};
type ConfirmAction =
  | { kind: "local-chats"; title: string; phrase: string; description: string }
  | { kind: "local-memory"; title: string; phrase: string; description: string }
  | { kind: "local-context"; title: string; phrase: string; description: string }
  | { kind: "local-library"; title: string; phrase: string; description: string }
  | { kind: "local-files"; title: string; phrase: string; description: string }
  | { kind: "local-active-pdf"; title: string; phrase: string; description: string }
  | { kind: "local-templates"; title: string; phrase: string; description: string }
  | { kind: "local-usage"; title: string; phrase: string; description: string }
  | { kind: "cloud"; category: CategorySpec; title: string; phrase: string; description: string };

type LocalCounts = { memory: number; messages: number; context: number; conversations: number; results: number; questions: number; attempts: number; templates: number; usage: number; cachedFiles: number; cachedBytes: number; recentFiles: number; drawings: number; sessions: number; notes: number; activePdfExists: boolean; activePdfBytes: number };

const emptyCounts: LocalCounts = { memory: 0, messages: 0, context: 0, conversations: 0, results: 0, questions: 0, attempts: 0, templates: 0, usage: 0, cachedFiles: 0, cachedBytes: 0, recentFiles: 0, drawings: 0, sessions: 0, notes: 0, activePdfExists: false, activePdfBytes: 0 };

function unwrap<T>(envelope: any, fallback: string): T {
  if (!envelope || envelope.ok !== true) throw new Error(envelope?.error?.message || fallback);
  return envelope.data as T;
}

function formatDate(value: number | null) {
  if (!value) return "Date unavailable";
  try { return new Date(value).toLocaleString(); } catch { return "Date unavailable"; }
}

export function ConfirmDialog({ action, typed, setTyped, busy, onClose, onConfirm }: {
  action: ConfirmAction;
  typed: string;
  setTyped: (value: string) => void;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const phrase = action.phrase;
  const correct = typed === phrase;
  const dialogRef = useRef<HTMLElement>(null);
  const busyRef = useRef(busy);
  const onCloseRef = useRef(onClose);
  busyRef.current = busy;
  onCloseRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const root = dialogRef.current;
    const getFocusable = () => Array.from(root?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])') || []).filter((el) => el.offsetParent !== null);
    getFocusable()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) { event.preventDefault(); onCloseRef.current(); return; }
      if (event.key !== "Tab") return;
      const focusable = getFocusable();
      if (!focusable.length) { event.preventDefault(); return; }
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => { document.removeEventListener("keydown", onKeyDown, true); previous?.focus?.(); };
  }, []);
  const destructive = action.kind === "cloud"
    ? "This sends a DELETE request to the selected provider's official API."
    : action.kind === "local-files" || action.kind === "local-active-pdf"
      ? "This permanently deletes cached document data from MARGYN's private user-data storage. Original source files outside MARGYN are not touched."
      : "This permanently removes the selected data from MARGYN's local AI database.";
  return (
    <AiModalLayer onClose={busy ? undefined : onClose} closeOnBackdrop={!busy}>
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="mg-data-delete-title"
          aria-describedby="mg-data-delete-description"
          ref={dialogRef}
          className="relative flex max-h-[min(88%,560px)] w-full max-w-[min(100%,28rem)] flex-col overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] shadow-[0_28px_90px_rgba(0,0,0,.42)]"
        >
          <div className="flex items-start gap-3 border-b border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-4 py-4 sm:px-5">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-red-500/25 bg-red-500/10 text-red-500">
              <ShieldAlert size={19} />
            </span>
            <div className="min-w-0 flex-1">
              <h3 id="mg-data-delete-title" className="text-[15px] font-semibold text-[var(--mg-text)]">{action.title}</h3>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--mg-muted)]">{action.description}</p>
            </div>
            <button type="button" className="rounded-lg p-1.5 text-[var(--mg-muted)] hover:bg-[var(--mg-surface)] hover:text-[var(--mg-text)] disabled:opacity-40" onClick={onClose} disabled={busy} aria-label="Close confirmation">
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <div className="space-y-3 overflow-y-auto px-4 py-4 sm:px-5">
            <div id="mg-data-delete-description" className="rounded-xl border border-red-500/20 bg-red-500/[0.06] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--mg-text)]">
              <strong className="text-red-500">Permanent action.</strong> {destructive} This action cannot be undone by MARGYN.
            </div>
            <div className="space-y-1.5">
              <label htmlFor="mg-data-delete-phrase" className="block text-[10px] font-semibold uppercase tracking-[.12em] text-[var(--mg-muted)]">Type this exact phrase to confirm</label>
              <div className="rounded-lg border border-[var(--mg-border)] bg-[var(--mg-bg)] px-3 py-2 font-mono text-[12px] font-bold tracking-wide text-[var(--mg-text)] select-all">{phrase}</div>
              <Input
                id="mg-data-delete-phrase"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter" && correct && !busy) onConfirm(); }}
                placeholder={phrase}
                className="h-10 font-mono tracking-wide"
                disabled={busy}
              />
              <p className={cx("text-[10px]", correct ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--mg-muted)]")}>
                {correct ? "Confirmation phrase matches." : "The action stays locked until the exact phrase matches."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-4 py-3 sm:px-5">
            <Btn variant="soft" onClick={onClose} disabled={busy}>Cancel</Btn>
            <Btn variant="danger" onClick={onConfirm} disabled={!correct || busy} className="border border-red-500/25 bg-red-600 px-3 text-white hover:bg-red-700 disabled:opacity-40">
              {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Trash2 size={13} />}
              {busy ? "Deleting…" : "Permanently delete"}
            </Btn>
          </div>
        </section>
    </AiModalLayer>
  );
}

function LocalActionCard({ icon, title, description, metric, actionLabel, onAction, disabled }: {
  icon: React.ReactNode; title: string; description: string; metric: string; actionLabel: string; onAction: () => void; disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] p-3 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--mg-surface-2)] text-[var(--mg-muted)]">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-[12px] font-semibold text-[var(--mg-text)]">{title}</div>
            <span className="rounded-full border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">Local only</span>
          </div>
          <p className="mt-0.5 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">{description}</p>
          <div className="mt-1 text-[10px] font-medium tabular-nums text-[var(--mg-text)]">{metric}</div>
        </div>
      </div>
      <Btn variant="danger" size="sm" onClick={onAction} disabled={disabled} className="shrink-0 self-end sm:self-center">
        <Trash2 size={12}/>{actionLabel}
      </Btn>
    </div>
  );
}

export function AIDataManagement() {
  const ai = useAi();
  const providerId = ai.settings.preferredProvider || "";
  const provider = ai.providers.find((item) => item.id === providerId) || null;
  const model = provider ? (ai.settings.models[provider.id] || provider.suggestedModels[0] || "") : "";
  const routeKey = `${providerId}\u0000${model}`;
  const routeKeyRef = useRef(routeKey);
  routeKeyRef.current = routeKey;
  const [capabilities, setCapabilities] = useState<{ supported: boolean; categories: CategorySpec[]; scopeNote: string; providerName: string } | null>(null);
  const [capBusy, setCapBusy] = useState(false);
  const [inventory, setInventory] = useState<CloudInventory | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [localCounts, setLocalCounts] = useState<LocalCounts>(emptyCounts);
  const [localBusy, setLocalBusy] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "bad" | "info"; text: string } | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [typed, setTyped] = useState("");

  const refreshLocalCounts = useCallback(async () => {
    try {
      const [counts, memory] = await Promise.all([aiStore.counts(), aiStore.listMemory()]);
      let files: Awaited<ReturnType<typeof coreStore.getFileLibraryStats>> = { cachedFiles: 0, cachedBytes: 0, recentFiles: 0, drawings: 0, sessions: 0, notes: 0 };
      let activePdf: Awaited<ReturnType<typeof coreStore.getActivePdfCacheStats>> = { exists: false, bytes: 0 };
      try { files = await coreStore.getFileLibraryStats(); } catch { /* local AI counters remain usable if document-library stats are unavailable */ }
      try { activePdf = await coreStore.getActivePdfCacheStats(); } catch { /* active-document cache is an independent optional store */ }
      setLocalCounts({
        memory: memory.length,
        messages: counts.messages.saved + counts.messages.temp,
        context: counts.context.saved + counts.context.temp,
        conversations: counts.conversations.saved + counts.conversations.temp,
        results: counts.results.saved + counts.results.temp,
        questions: counts.questions?.saved + counts.questions?.temp || 0,
        attempts: counts.attempts?.saved + counts.attempts?.temp || 0,
        templates: counts.templates?.saved + counts.templates?.temp || 0,
        usage: counts.usage?.saved + counts.usage?.temp || 0,
        cachedFiles: files.cachedFiles,
        cachedBytes: files.cachedBytes,
        recentFiles: files.recentFiles,
        drawings: files.drawings,
        sessions: files.sessions,
        notes: files.notes,
        activePdfExists: activePdf.exists,
        activePdfBytes: activePdf.bytes,
      });
    } catch {
      setLocalCounts(emptyCounts);
    }
  }, []);

  const refreshCapabilities = useCallback(async () => {
    const requestedProviderId = providerId;
    const requestedRoute = routeKey;
    setCapabilities(null);
    setInventory(null);
    if (!requestedProviderId) { setCapBusy(false); return; }
    setCapBusy(true);
    try {
      const api = window.electronAPI;
      if (!api?.aiCloudStorageCapabilities) throw new Error("Desktop bridge unavailable.");
      const result = unwrap<any>(await api.aiCloudStorageCapabilities(requestedProviderId), "Could not read provider storage capabilities.");
      if (routeKeyRef.current !== requestedRoute) return;
      setCapabilities({ supported: !!result.supported, categories: Array.isArray(result.categories) ? result.categories : [], scopeNote: String(result.scopeNote || ""), providerName: String(result.providerName || provider?.name || requestedProviderId) });
    } catch (error) {
      if (routeKeyRef.current !== requestedRoute) return;
      setCapabilities({ supported: false, categories: [], scopeNote: error instanceof Error ? error.message : "Could not read provider capabilities.", providerName: provider?.name || requestedProviderId });
    } finally { if (routeKeyRef.current === requestedRoute) setCapBusy(false); }
  }, [providerId, provider?.name, routeKey]);

  useEffect(() => { void refreshLocalCounts(); }, [refreshLocalCounts]);
  useEffect(() => { void refreshCapabilities(); }, [refreshCapabilities]);
  useEffect(() => {
    // Never leave an inventory or typed confirmation tied to a previous route.
    setInventory(null);
    setScanBusy(false);
    setConfirmAction(null);
    setTyped("");
    setMessage(null);
  }, [providerId, model]);

  const scanCloud = useCallback(async () => {
    const requestedRoute = routeKey;
    if (!providerId || !model || !provider?.status.configured) return;
    setScanBusy(true); setMessage(null); setInventory(null);
    try {
      const api = window.electronAPI;
      if (!api?.aiCloudStorageScan) throw new Error("Desktop bridge unavailable.");
      const result = unwrap<CloudInventory>(await api.aiCloudStorageScan(providerId, model), "Could not scan provider storage.");
      if (routeKeyRef.current !== requestedRoute) return;
      setInventory(result);
      if (result.complete) setMessage({ tone: "ok", text: `Inventory refreshed for ${result.providerName} · ${Object.values(result.counts || {}).reduce((a, b) => a + b, 0)} remote resources found.` });
      else setMessage({ tone: "bad", text: "The inventory is incomplete. Deletion is disabled until the selected category is fully scanned across assigned keys." });
    } catch (error) {
      if (routeKeyRef.current !== requestedRoute) return;
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "Provider storage scan failed." });
    } finally { if (routeKeyRef.current === requestedRoute) setScanBusy(false); }
  }, [providerId, model, provider?.status.configured, routeKey]);

  const openLocalConfirm = (kind: "local-memory" | "local-context" | "local-library" | "local-files" | "local-active-pdf" | "local-templates" | "local-usage") => {
    const action: ConfirmAction = kind === "local-memory"
      ? { kind, title: "Clear local AI memory", phrase: "DELETE LOCAL MEMORY", description: "Removes every saved and temporary memory note stored in MARGYN. This does not contact the model provider." }
      : kind === "local-context"
        ? { kind, title: "Clear local conversation context", phrase: "CLEAR LOCAL CONTEXT", description: "Deletes chat messages, rolling summaries and serialized local context while keeping chat records and titles. Future requests will no longer include the removed history." }
        : kind === "local-library"
          ? { kind, title: "Clear generated AI library", phrase: "DELETE LOCAL LIBRARY", description: "Permanently deletes generated Lessons, Quizzes, quiz questions, attempts and their attached follow-up conversations from MARGYN's local AI database. Ordinary standalone chats and memory notes stay intact." }
          : kind === "local-files"
            ? { kind, title: "Clear MARGYN document library", phrase: "DELETE DOCUMENT LIBRARY", description: "Deletes PDF/document copies stored inside MARGYN's managed library and clears local Recent Files, annotations, notes and study-session records. Original files in your own Windows folders, Downloads and Desktop are never deleted." }
            : kind === "local-active-pdf"
              ? { kind, title: "Clear active PDF resume cache", phrase: "CLEAR ACTIVE PDF CACHE", description: "Removes only MARGYN's private copy used to restore the active PDF after restarting the app. It does not delete the original file from your Windows folders. The currently open in-memory page may remain visible until it is closed or the app restarts." }
              : kind === "local-templates"
            ? { kind, title: "Delete saved prompt templates", phrase: "DELETE LOCAL TEMPLATES", description: "Permanently deletes user-created Lesson and Quiz prompt templates from saved and temporary MARGYN storage. Built-in system prompts and AI provider settings are not affected." }
            : { kind, title: "Clear local usage analytics", phrase: "CLEAR LOCAL USAGE", description: "Deletes MARGYN's local per-day/provider/model request and token counters. This does not reset provider billing, account quotas, rate limits or server-side usage records." };
    setTyped(""); setConfirmAction(action); setMessage(null);
  };

  const openCloudConfirm = (category: CategorySpec, count: number) => {
    setTyped("");
    setConfirmAction({
      kind: "cloud", category, title: `Delete ${category.title.toLowerCase()}?`, phrase: category.confirm,
      description: `This will permanently delete ${count} resource${count === 1 ? "" : "s"} from ${capabilities?.providerName || provider?.name || providerId}, across the API keys assigned to ${model}. Review the listed names before confirming.`,
    });
    setMessage(null);
  };

  const runConfirmedAction = async () => {
    if (!confirmAction || typed !== confirmAction.phrase) return;
    const action = confirmAction;
    const requestedRoute = routeKey;
    setMessage(null);
    if (action.kind === "cloud") {
      if (!inventory || !providerId || !model || inventory.providerId !== providerId || inventory.model !== model) return;
      setCloudBusy(true);
      try {
        const expectedItems = inventory.accounts.flatMap((account) => account.categories[action.category.id] || []).map((item) => ({ keyId: item.keyId, id: item.id }));
        const api = window.electronAPI;
        if (!api?.aiCloudStorageDelete) throw new Error("Desktop bridge unavailable.");
        const result = unwrap<{ deleted: number; failed: number; total: number; results: Array<{ name: string; status: string; error?: string }> }>(
          await api.aiCloudStorageDelete(providerId, model, action.category.id, action.phrase, expectedItems),
          "Provider-side deletion failed.",
        );
        if (routeKeyRef.current !== requestedRoute) return;
        setConfirmAction(null); setTyped("");
        await scanCloud();
        if (routeKeyRef.current !== requestedRoute) return;
        if (result.failed) setMessage({ tone: "bad", text: `Provider confirmed ${result.deleted} deletion(s); ${result.failed} resource(s) failed. Inspect the provider console before retrying.` });
        else setMessage({ tone: "ok", text: `${result.deleted} resource(s) deleted and confirmed by ${capabilities?.providerName || provider?.name || providerId}.` });
      } catch (error) {
        if (routeKeyRef.current !== requestedRoute) return;
        setConfirmAction(null); setTyped("");
        const detail = error instanceof Error ? error.message : "Provider-side deletion failed. No success was assumed.";
        await scanCloud();
        if (routeKeyRef.current === requestedRoute) setMessage({ tone: "bad", text: detail });
      } finally { setCloudBusy(false); }
      return;
    }

    setLocalBusy(true);
    try {
      if (action.kind === "local-memory") {
        const deleted = await aiStore.clearMemory();
        setMessage({ tone: "ok", text: `${deleted} local memory item(s) deleted.` });
      } else if (action.kind === "local-context") {
        const result = await aiStore.clearConversationContext();
        setMessage({ tone: "ok", text: `Local context cleared: ${result.messages} message(s) removed from ${result.conversations} conversation(s). Chat names were kept.` });
      } else if (action.kind === "local-library") {
        const result = await aiStore.clearLocalLibrary();
        setMessage({ tone: "ok", text: `Local AI library cleared: ${result.results} result(s), ${result.questions} question(s), ${result.attempts} attempt(s) and ${result.conversations} follow-up conversation(s) removed.` });
      } else if (action.kind === "local-files") {
        const result = await coreStore.clearFileLibraryData();
        setMessage({ tone: result.failedFiles ? "bad" : "ok", text: `Document library cleanup: ${result.cachedFiles} cached file(s), ${result.recentFiles} recent document(s), ${result.drawings} drawing(s), ${result.notes} note(s) and ${result.sessions} study session(s) removed.${result.failedFiles ? ` ${result.failedFiles} cached file(s) could not be removed; refresh and retry.` : " All managed cached files were removed."} Original disk files were not touched.` });
      } else if (action.kind === "local-active-pdf") {
        const removed = await coreStore.clearActivePdfCache();
        setMessage({ tone: "ok", text: removed ? "The active PDF resume cache was cleared. The original source file was not touched." : "No active PDF resume cache was available to clear." });
      } else if (action.kind === "local-templates") {
        const deleted = await aiStore.clearLocalTemplates();
        setMessage({ tone: "ok", text: `${deleted} user-created prompt template(s) deleted.` });
      } else {
        const deleted = await aiStore.clearLocalUsage();
        setMessage({ tone: "ok", text: `${deleted} local usage analytics record(s) cleared. Provider-side billing and quotas are unchanged.` });
      }
      setConfirmAction(null); setTyped("");
      await refreshLocalCounts();
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "Local cleanup failed." });
    } finally { setLocalBusy(false); }
  };

  const cloudItemsFor = (categoryId: string) => inventory?.accounts.flatMap((account) => account.categories[categoryId] || []) || [];
  const providerConfigured = !!provider?.status.configured;

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-3 py-2.5">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[rgb(var(--nm-accent)/.11)] text-[var(--mg-accent)]"><ShieldAlert size={15}/></span>
          <div className="min-w-0 flex-1">
            <div className="text-[11.5px] font-semibold text-[var(--mg-text)]">Local memory is not provider memory</div>
            <p className="mt-0.5 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">
              MARGYN stores conversation history, summaries and saved memory locally, then includes relevant history in later API requests. Most model APIs do not expose a general-purpose "clear my model memory" endpoint. Cloud actions below appear only when the selected provider has a documented storage API.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2"><HardDrive size={14} className="text-[var(--mg-muted)]"/><h3 className="text-[11.5px] font-semibold text-[var(--mg-text)]">MARGYN local data</h3></div>
          <Btn size="sm" variant="soft" onClick={() => void refreshLocalCounts()} disabled={localBusy}><RefreshCw size={11}/>Refresh</Btn>
        </div>
        <LocalActionCard
          icon={<BrainCircuit size={15}/>}
          title="Saved AI memory"
          description="Memory notes maintained by MARGYN. Removing these does not erase provider logs, account history or a model's training data."
          metric={`${localCounts.memory} memory item(s)`}
          actionLabel="Clear memory"
          onAction={() => openLocalConfirm("local-memory")}
          disabled={localBusy || localCounts.memory === 0}
        />
        <LocalActionCard
          icon={<History size={15}/>}
          title="Conversation context & history"
          description="Deletes local chat messages, summaries and context payloads, but keeps chat titles and empty conversation entries. This stops MARGYN from resending that local history in future turns."
          metric={`${localCounts.messages} message(s) · ${localCounts.context} context record(s) · ${localCounts.conversations} chat record(s)`}
          actionLabel="Clear context"
          onAction={() => openLocalConfirm("local-context")}
          disabled={localBusy || (localCounts.messages === 0 && localCounts.context === 0)}
        />
        <LocalActionCard
          icon={<FileStack size={15}/>}
          title="Saved AI Library"
          description="Deletes generated Lessons, Quizzes, question banks, attempts and their attached follow-up conversations. It does not delete the original PDFs or files in your Windows Downloads folder."
          metric={`${localCounts.results} lesson/quiz result(s) · ${localCounts.questions} question(s) · ${localCounts.attempts} attempt(s)`}
          actionLabel="Clear AI Library"
          onAction={() => openLocalConfirm("local-library")}
          disabled={localBusy || (localCounts.results === 0 && localCounts.questions === 0 && localCounts.attempts === 0)}
        />
        <LocalActionCard
          icon={<FileStack size={15}/>}
          title="MARGYN document file library"
          description="Deletes MARGYN-managed cached PDF/document copies and clears Recent Files, drawings, notes and study-session records. Original files in your Windows folders are not deleted."
          metric={`${localCounts.cachedFiles} cached file(s) · ${localCounts.recentFiles} recent document(s) · ${localCounts.drawings} drawing(s) · ${localCounts.notes} note(s) · ${localCounts.sessions} session(s) · ${(localCounts.cachedBytes / (1024 * 1024)).toFixed(1)} MB stored`}
          actionLabel="Clear file library"
          onAction={() => openLocalConfirm("local-files")}
          disabled={localBusy || (localCounts.cachedFiles === 0 && localCounts.recentFiles === 0 && localCounts.drawings === 0 && localCounts.notes === 0 && localCounts.sessions === 0)}
        />
        <LocalActionCard
          icon={<FileStack size={15}/>}
          title="Active PDF resume cache"
          description="Removes the private copy used to restore the active PDF after restarting MARGYN. The original file in your Windows folders is preserved."
          metric={localCounts.activePdfExists ? `${(localCounts.activePdfBytes / (1024 * 1024)).toFixed(1)} MB cached` : "No active PDF cache"}
          actionLabel="Clear active PDF cache"
          onAction={() => openLocalConfirm("local-active-pdf")}
          disabled={localBusy || !localCounts.activePdfExists}
        />
        <LocalActionCard
          icon={<FileStack size={15}/>}
          title="Custom prompt templates"
          description="Deletes only user-created Lesson and Quiz prompt templates. Built-in prompts, provider configuration and API keys are preserved."
          metric={`${localCounts.templates} custom template(s)`}
          actionLabel="Delete templates"
          onAction={() => openLocalConfirm("local-templates")}
          disabled={localBusy || localCounts.templates === 0}
        />
        <LocalActionCard
          icon={<History size={15}/>}
          title="Local usage analytics"
          description="Clears MARGYN's saved request/token counters and charts. It does not reset provider-side billing, quotas, rate limits or account usage."
          metric={`${localCounts.usage} usage record(s)`}
          actionLabel="Clear analytics"
          onAction={() => openLocalConfirm("local-usage")}
          disabled={localBusy || localCounts.usage === 0}
        />
      </div>

      <div className="space-y-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2"><Cloud size={14} className="text-[var(--mg-muted)]"/><h3 className="text-[11.5px] font-semibold text-[var(--mg-text)]">Provider cloud storage</h3></div>
          <Btn size="sm" variant="soft" onClick={() => void refreshCapabilities()} disabled={capBusy}><RefreshCw size={11}/>Check support</Btn>
        </div>
        {provider ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--mg-surface-2)] px-2.5 py-2">
            <span className="text-[10px] font-semibold text-[var(--mg-muted)]">ACTIVE ROUTE</span>
            <span className="text-[11px] font-semibold text-[var(--mg-text)]">{provider.name}</span>
            <span className="max-w-full truncate rounded-md border border-[var(--mg-border)] px-1.5 py-0.5 text-[10px] text-[var(--mg-muted)]">{model || "No model selected"}</span>
            {!providerConfigured && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300">API key not configured</span>}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[var(--mg-border)] px-3 py-3 text-center text-[11px] text-[var(--mg-muted)]">No active provider/model is selected. Choose one in the Providers tab first.</div>
        )}
        {capBusy ? <p className="text-[10.5px] text-[var(--mg-muted)]">Checking documented provider capabilities…</p> : capabilities?.supported ? (
          <>
            <p className="text-[10px] leading-relaxed text-[var(--mg-muted)]">{capabilities.scopeNote}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Btn size="sm" variant="primary" onClick={() => void scanCloud()} disabled={!providerConfigured || !model || scanBusy || cloudBusy}>
                {scanBusy ? <LoaderCircle size={12} className="animate-spin"/> : <Cloud size={12}/>}Scan provider storage
              </Btn>
              {inventory && <span className={cx("text-[10px] font-medium", Object.values(inventory.categoryComplete || {}).every(Boolean) ? "text-emerald-600 dark:text-emerald-400" : "text-amber-700 dark:text-amber-300")}>{Object.values(inventory.categoryComplete || {}).every(Boolean) ? `Scanned ${new Date(inventory.scannedAt).toLocaleTimeString()}` : "Some categories incomplete · affected actions locked"}</span>}
            </div>
            {inventory && capabilities.categories.map((category) => {
              const items = cloudItemsFor(category.id);
              const categoryReady = inventory.categoryComplete?.[category.id] === true;
              const errors = inventory.categoryErrors?.[category.id] || inventory.accounts.flatMap((account) => account.errors);
              return (
                <div key={category.id} className="space-y-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] p-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><span className="text-[11.5px] font-semibold text-[var(--mg-text)]">{category.title}</span><span className="rounded-full bg-[var(--mg-surface-2)] px-1.5 py-0.5 text-[9px] tabular-nums text-[var(--mg-muted)]">{items.length} found</span></div>
                      <p className="mt-0.5 text-[10px] leading-relaxed text-[var(--mg-muted)]">{category.description}</p>
                    </div>
                    <Btn size="sm" variant="danger" onClick={() => openCloudConfirm(category, items.length)} disabled={!categoryReady || !items.length || scanBusy || cloudBusy}>
                      <Trash2 size={11}/>Delete all ({items.length})
                    </Btn>
                  </div>
                  {items.length > 0 ? (
                    <ul className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-[var(--mg-border)] bg-[var(--mg-surface)] p-1.5">
                      {items.slice(0, 80).map((item) => (
                        <li key={`${item.keyId}:${item.id}`} className="flex items-start gap-2 rounded-md px-1.5 py-1">
                          <Database size={12} className="mt-0.5 shrink-0 text-[var(--mg-muted)]"/>
                          <div className="min-w-0 flex-1">
                            <div className="break-all text-[10.5px] font-medium text-[var(--mg-text)]">{item.name}</div>
                            <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[9px] text-[var(--mg-muted)]"><span>{item.keyName}</span><span>{item.detail}</span>{item.createdAt && <span>{formatDate(item.createdAt)}</span>}</div>
                          </div>
                        </li>
                      ))}
                      {items.length > 80 && <li className="px-2 py-1 text-[9px] text-[var(--mg-muted)]">And {items.length - 80} more resource(s)…</li>}
                    </ul>
                  ) : <div className="rounded-lg border border-dashed border-[var(--mg-border)] px-3 py-3 text-center text-[10px] text-[var(--mg-muted)]">No resources found in this category.</div>}
                  {errors.length > 0 && <div className="rounded-lg border border-amber-500/20 bg-amber-500/[.06] p-2 text-[9.5px] leading-relaxed text-amber-800 dark:text-amber-200"><strong>Scan incomplete:</strong> {errors.join(" · ")}</div>}
                </div>
              );
            })}
          </>
        ) : capabilities ? (
          <div className="rounded-lg border border-dashed border-[var(--mg-border)] px-3 py-3 text-[10.5px] leading-relaxed text-[var(--mg-muted)]">
            <div className="mb-1 flex items-center gap-2 font-semibold text-[var(--mg-text)]"><LockKeyhole size={13}/>No supported cloud cleanup API</div>
            {capabilities.scopeNote || `${provider?.name || "This provider"} does not expose a documented remote file/cache deletion endpoint through MARGYN's current integration. No delete action is shown.`}
          </div>
        ) : null}
        {message && <div role="status" className={cx("rounded-lg px-2.5 py-2 text-[10.5px] leading-relaxed", message.tone === "ok" ? "border border-emerald-500/20 bg-emerald-500/[.06] text-emerald-700 dark:text-emerald-300" : message.tone === "bad" ? "border border-red-500/20 bg-red-500/[.06] text-red-700 dark:text-red-300" : "border border-[var(--mg-border)] bg-[var(--mg-surface-2)] text-[var(--mg-muted)]")}>{message.text}</div>}
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/[.05] px-2.5 py-2 text-[9.5px] leading-relaxed text-[var(--mg-muted)]">
        <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600"/>
        <p>Deleting files or explicit caches may release provider storage used by those objects, but it does <strong>not</strong> reset rate limits, billing counters, account quotas, provider retention logs, training-data policies or a model's context-window limit. Files saved through Windows “Save As” are outside this cleanup because MARGYN does not own their chosen paths.</p>
      </div>

      {confirmAction && <ConfirmDialog action={confirmAction} typed={typed} setTyped={setTyped} busy={localBusy || cloudBusy} onClose={() => { if (!localBusy && !cloudBusy) { setConfirmAction(null); setTyped(""); } }} onConfirm={() => void runConfirmedAction()} />}
    </div>
  );
}
