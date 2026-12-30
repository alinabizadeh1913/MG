"use client";
import React, { useEffect, useRef, useState } from "react";
import {
  BookOpen, BrainCircuit, CheckCircle2, ClipboardList, Copy, Database, ExternalLink,
  Eye, EyeOff, HardDrive, Image as ImageIcon, KeyRound, MessagesSquare, Pencil, Plus, Plug, RefreshCw, Save, Settings2,
  ShieldCheck, SlidersHorizontal, Trash2, UserRound,
} from "lucide-react";
import BackupPanel from "../BackupPanel";
import { DIFFICULTIES, type Difficulty } from "@/ai/types";
import { TEACHING_STYLES, PRIVATE_MENTOR_TEMPLATE_ID, builtinsFor } from "@/ai/templates";
import { setProviderEnabled } from "@/ai/client";
import * as aiStore from "@/db/ai";
import type { PersonalKeyEntry } from "@/db/ai";
import { useAi } from "./aiContext";
import { ActiveProviderHub } from "./ActiveProviderHub";
import { ConfirmDialog } from "./AIDataManagement";
import { cancelRunningChatJobs } from "@/ai/generationJobs";
import { AIDataManagement } from "./AIDataManagement";
import { AiModalLayer, Btn, Chip, Field, Input, Select, Spinner, Toggle, cx } from "./ui";

const MAGAZINE_COMPANIES = [
  "Google Gemini",
  "Groq",
  "Cloudflare Workers AI",
  "Requesty",
  "BazaarLink.ai",
  "OpenRouter",
  "OpenAI",
  "Anthropic",
  "DeepSeek",
  "NVIDIA NIM",
  "AMD Radeon",
  "Other",
] as const;

function PersonalKeyMagazine() {
  const [entries, setEntries] = useState<PersonalKeyEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [showIds, setShowIds] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ label: "", company: "Google Gemini", apiKey: "", baseUrl: "", note: "" });

  const reload = async () => {
    setLoading(true);
    try {
      setLoadError("");
      setEntries(await aiStore.loadPersonalKeyMagazine());
    } catch (error) {
      setEntries([]);
      setLoadError(error instanceof Error ? error.message : "Secure storage is unavailable. Saved keys were not opened.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void reload(); }, []);

  const persist = async (next: PersonalKeyEntry[]) => {
    setBusy(true);
    setMessage("");
    try {
      await aiStore.savePersonalKeyMagazine(next);
      setEntries(next);
      setLoadError("");
      setMessage("Saved with operating-system encryption.");
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not securely save the magazine.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const startAdd = () => {
    setEditingId("new");
    setDraft({ label: "", company: "Google Gemini", apiKey: "", baseUrl: "", note: "" });
  };

  const startEdit = (row: PersonalKeyEntry) => {
    setEditingId(row.id);
    setDraft({
      label: row.label,
      company: row.company || "Other",
      apiKey: row.apiKey,
      baseUrl: row.baseUrl || "",
      note: row.note || "",
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraft({ label: "", company: "Google Gemini", apiKey: "", baseUrl: "", note: "" });
  };

  const saveDraft = async () => {
    const key = draft.apiKey.trim();
    if (!key) {
      setMessage("API key is required.");
      return;
    }
    const now = Date.now();
    if (editingId === "new") {
      const row: PersonalKeyEntry = {
        id: aiStore.aiId("pkm"),
        label: draft.label.trim() || draft.company,
        company: draft.company,
        apiKey: key,
        baseUrl: draft.baseUrl.trim(),
        note: draft.note.trim(),
        createdAt: now,
        updatedAt: now,
      };
      if (await persist([row, ...entries])) cancelEdit();
      return;
    } else if (editingId) {
      const next = entries.map((row) =>
        row.id === editingId
          ? {
              ...row,
              label: draft.label.trim() || draft.company,
              company: draft.company,
              apiKey: key,
              baseUrl: draft.baseUrl.trim(),
              note: draft.note.trim(),
              updatedAt: now,
            }
          : row,
      );
      if (await persist(next)) cancelEdit();
    }
  };

  const remove = async (id: string) => {
    if (await persist(entries.filter((row) => row.id !== id))) {
      setPendingDeleteId(null);
      setMessage("API key deleted.");
    }
  };

  const copyKey = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("API key copied.");
    } catch {
      setMessage("Could not copy to clipboard.");
    }
  };

  const mask = (value: string) => {
    if (value.length <= 10) return "••••••••";
    return `${value.slice(0, 6)}…${value.slice(-4)}`;
  };

  return (
    <Section
      icon={<KeyRound size={14} />}
      title="Personal API key magazine"
      description="Local notebook for your keys — view, copy, edit anytime. Separate from the encrypted Provider vault used for live calls."
    >
      <div className="mg-callout rounded-lg px-2.5 py-2 text-[10.5px] leading-relaxed">
        Saved API keys are encrypted at rest with the operating-system secure storage. They are decrypted only when this local screen loads them so you can view, copy and edit them. Do not share screenshots, clipboard contents or exported diagnostics containing secrets.
      </div>
      {loadError && <p role="alert" className="text-[10.5px] leading-relaxed text-amber-400">{loadError}</p>}

      {editingId && (
        <div className="space-y-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)] p-3">
          <div className="text-[11.5px] font-semibold text-[var(--mg-text)]">{editingId === "new" ? "Add key" : "Edit key"}</div>
          <Field label="Label">
            <Input value={draft.label} onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))} placeholder="e.g. Gemini main / Groq backup" />
          </Field>
          <Field label="Company / provider">
            <Select value={draft.company} onChange={(e) => setDraft((d) => ({ ...d, company: e.target.value }))}>
              {MAGAZINE_COMPANIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="API key">
            <Input value={draft.apiKey} onChange={(e) => setDraft((d) => ({ ...d, apiKey: e.target.value }))} placeholder="Paste API key" spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="Base URL (optional)">
            <Input value={draft.baseUrl} onChange={(e) => setDraft((d) => ({ ...d, baseUrl: e.target.value }))} placeholder="https://…" spellCheck={false} />
          </Field>
          <Field label="Note (optional)">
            <Input value={draft.note} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} placeholder="Free tier, account email…" />
          </Field>
          <div className="flex flex-wrap gap-1.5">
            <Btn variant="primary" onClick={() => void saveDraft()} disabled={busy}>{busy ? <Spinner /> : <Save size={13} />}Save</Btn>
            <Btn variant="soft" onClick={cancelEdit}>Cancel</Btn>
          </div>
        </div>
      )}

      {!editingId && (
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="primary" onClick={startAdd} disabled={loading || !!loadError}><Plus size={13} />Add API key</Btn>
          <Btn variant="soft" onClick={() => void reload()} disabled={loading}><RefreshCw size={13} />Refresh</Btn>
          <span className="text-[10.5px] text-[var(--mg-muted)]">{entries.length} saved</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-[11px] text-[var(--mg-muted)]"><Spinner />Loading magazine…</div>
      ) : loadError && !editingId ? (
        <p role="alert" className="rounded-lg border border-dashed border-amber-500/30 px-3 py-4 text-center text-[11px] text-amber-400">
          The key magazine could not finish loading. No saved entries were changed. See the error above, resolve it, then refresh.
        </p>
      ) : entries.length === 0 && !editingId ? (
        <p className="rounded-lg border border-dashed border-[var(--mg-border)] px-3 py-4 text-center text-[11px] text-[var(--mg-muted)]">
          Empty magazine. Add keys from Gemini, Groq, Cloudflare, Requesty, BazaarLink, …
        </p>
      ) : (
        <div className="space-y-1">
          {entries.map((row) => {
            const visible = !!showIds[row.id];
            return (
              <div key={row.id} className="rounded-lg border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-2 py-1">
                <div className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1 overflow-hidden">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[11.5px] font-semibold text-[var(--mg-text)]">{row.label}</span>
                      <Chip tone="accent">{row.company}</Chip>
                    </div>
                    <div className="truncate font-mono text-[10px] leading-tight text-[var(--mg-muted)]" title={visible ? row.apiKey : undefined}>
                      {visible ? row.apiKey : mask(row.apiKey)}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-nowrap items-center gap-0">
                    <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--mg-muted)] hover:bg-[var(--mg-surface)] hover:text-[var(--mg-text)]" onClick={() => setShowIds((s) => ({ ...s, [row.id]: !visible }))} aria-label={visible ? "Hide key" : "Show key"}>
                      {visible ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                    <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--mg-muted)] hover:bg-[var(--mg-surface)] hover:text-[var(--mg-text)]" onClick={() => void copyKey(row.apiKey)} aria-label="Copy key">
                      <Copy size={12} />
                    </button>
                    <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--mg-muted)] hover:bg-[var(--mg-surface)] hover:text-[var(--mg-text)]" onClick={() => startEdit(row)} aria-label="Edit key">
                      <Pencil size={12} />
                    </button>
                    <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--mg-muted)] hover:bg-[var(--mg-surface)] hover:text-red-400" onClick={() => setPendingDeleteId(row.id)} aria-label="Delete key">
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                {pendingDeleteId === row.id && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2">
                    <span className="text-[11px] text-red-300">Delete “{row.label}” permanently?</span>
                    <Btn size="sm" variant="danger" onClick={() => void remove(row.id)} disabled={busy}>Yes, delete</Btn>
                    <Btn size="sm" onClick={() => setPendingDeleteId(null)}>Cancel</Btn>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {message ? <p className="text-[10.5px] text-[var(--mg-muted)]">{message}</p> : null}
    </Section>
  );
}

const COUNT_PRESETS = [2, 4, 6, 8, 10, 12] as const;
const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: "Easy", normal: "Medium", hard: "Hard", very_hard: "Very hard / Extreme", expert: "Olympiad / Genius / Research",
};

function resizeMix(total: number, current: Record<Difficulty, number>): Record<Difficulty, number> {
  const safeTotal = Math.max(1, Math.min(40, Math.round(total)));
  const weightSum = DIFFICULTIES.reduce((sum, level) => sum + Math.max(0, current[level] || 0), 0);
  const fallback: Record<Difficulty, number> = { easy: 0, normal: 0, hard: 0, very_hard: 7, expert: 3 };
  const source = weightSum > 0 ? current : fallback;
  const sum = weightSum > 0 ? weightSum : 10;
  const raw = DIFFICULTIES.map((level) => safeTotal * Math.max(0, source[level] || 0) / sum);
  const out = raw.map(Math.floor);
  const left = safeTotal - out.reduce((a, b) => a + b, 0);
  raw.map((n, i) => ({ i, remainder: n - Math.floor(n) })).sort((a, b) => b.remainder - a.remainder).slice(0, left).forEach(({ i }) => { out[i] += 1; });
  return Object.fromEntries(DIFFICULTIES.map((level, i) => [level, out[i]])) as Record<Difficulty, number>;
}

function Section({ icon, title, description, children }: { icon: React.ReactNode; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[rgb(var(--nm-accent)/.12)] text-[var(--mg-accent)]">{icon}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[12.5px] font-semibold text-[var(--mg-text)]">{title}</h2>
          {description && <p className="text-[10px] leading-snug text-[var(--mg-muted)]">{description}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function getDefaultTemplateId(kind: "lesson" | "quiz", settings: ReturnType<typeof useAi>["settings"]) {
  if (settings.defaultTemplate[kind]) return settings.defaultTemplate[kind]!;
  if (kind === "lesson") {
    const mentor = builtinsFor("lesson").find((t) => t.id === PRIVATE_MENTOR_TEMPLATE_ID);
    if (mentor) return mentor.id;
  }
  return builtinsFor(kind)[0]?.id ?? "";
}

type DbInfo = { path?: string; size?: number; hasBackup?: boolean; backups?: string[]; mtime?: number | null };
type AiCounts = Awaited<ReturnType<typeof aiStore.counts>>;

const DELETE_ALL_PHRASE = "DELETE ALL CHATS";

function ChatCleanupPanel() {
  const [chats, setChats] = useState<Array<aiStore.ConversationRow & { preview: string }>>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [confirmAll, setConfirmAll] = useState(false);
  const [typed, setTyped] = useState("");
  const deletingAllRef = useRef(false);

  const reload = async () => {
    try {
      const rows = await aiStore.listChats({ limit: 200 });
      setChats(rows);
      setSelected({});
    } catch {
      setChats([]);
    }
  };

  useEffect(() => { void reload(); }, []);

  const selectedIds = Object.keys(selected).filter((id) => selected[id]);
  const allSelected = chats.length > 0 && selectedIds.length === chats.length;

  const toggleOne = (id: string) => setSelected((s) => ({ ...s, [id]: !s[id] }));
  const toggleAll = () => {
    if (allSelected) setSelected({});
    else setSelected(Object.fromEntries(chats.map((c) => [c.id, true])));
  };

  const deleteSelected = async () => {
    if (!selectedIds.length) return;
    setBusy(true); setMsg("");
    try {
      for (const id of selectedIds) await aiStore.deleteChat(id);
      setMsg(`${selectedIds.length} chat${selectedIds.length === 1 ? "" : "s"} deleted.`);
      await reload();
    } catch {
      setMsg("Could not delete selected chats.");
    } finally { setBusy(false); }
  };

  const closeConfirm = () => { setConfirmAll(false); setTyped(""); };
  const deleteAll = async () => {
    if (deletingAllRef.current || typed !== DELETE_ALL_PHRASE) return;
    deletingAllRef.current = true;
    setBusy(true); setMsg("");
    try {
      cancelRunningChatJobs();
      const count = await aiStore.deleteAllChats();
      setMsg(`${count} chat${count === 1 ? "" : "s"} deleted.`);
    } catch (e) {
      setMsg(`Deleting chats failed: ${e instanceof Error ? e.message : "unknown error"}. Some chats may remain or return after a restart.`);
    } finally {
      window.dispatchEvent(new CustomEvent("margyn-chats-cleared"));
      await reload();
      closeConfirm(); setBusy(false); deletingAllRef.current = false;
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Btn size="sm" variant="soft" onClick={() => void reload()} disabled={busy}><RefreshCw size={12} />Refresh</Btn>
        <Btn size="sm" variant="soft" onClick={toggleAll} disabled={!chats.length || busy}>
          {allSelected ? "Clear selection" : "Select all"}
        </Btn>
        <Btn size="sm" variant="danger" onClick={() => void deleteSelected()} disabled={!selectedIds.length || busy}>
          <Trash2 size={12} />Delete selected{selectedIds.length ? ` (${selectedIds.length})` : ""}
        </Btn>
        {/* Not tied to the listed rows: the list is capped and shows one workspace. */}
        <Btn size="sm" variant="danger" onClick={() => setConfirmAll(true)} disabled={busy}>
          <Trash2 size={12} />Delete all
        </Btn>
        {confirmAll && (
          <ConfirmDialog
            action={{ kind: "local-chats", title: "Delete all chats", phrase: DELETE_ALL_PHRASE,
              description: "Deletes every chat conversation and its messages, saved and temporary, global and project. Lessons, quizzes, attempts, library content, lesson follow-ups, AI memory, API keys, settings and PDF files are kept. Copies already saved inside .margyn project files are not edited." }}
            typed={typed} setTyped={setTyped} busy={busy}
            onClose={closeConfirm} onConfirm={() => void deleteAll()}
          />
        )}
      </div>

      {chats.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--mg-border)] px-3 py-6 text-center text-[12px] text-[var(--mg-muted)]">
          No saved chats yet.
        </div>
      ) : (
        <ul className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-[var(--mg-border)] bg-[var(--mg-bg)] p-1.5">
          {chats.map((c) => {
            const checked = !!selected[c.id];
            const title = c.title?.trim() || c.preview?.slice(0, 48) || "Untitled chat";
            const when = new Date(c.updatedAt).toLocaleString();
            return (
              <li key={c.id}>
                <label className={cx(
                  "flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors",
                  checked ? "bg-[rgb(var(--nm-accent)/.12)]" : "hover:bg-[var(--mg-surface-2)]",
                )}>
                  <input type="checkbox" className="mt-1 accent-[var(--mg-accent)]" checked={checked} onChange={() => toggleOne(c.id)} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium text-[var(--mg-text)]">{title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-[var(--mg-muted)]">
                      {c.provider && <span className="uppercase tracking-wide">{c.provider}</span>}
                      {c.model && <span className="truncate max-w-[140px]">{c.model}</span>}
                      <span className="tabular-nums">{when}</span>
                    </div>
                  </div>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {msg && <p role="status" className="text-[11px] text-[var(--mg-muted)]">{msg}</p>}
    </div>
  );
}

const CLEAR_STORAGE_PHRASE = "CLEAR STORAGE";

function formatStorageSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ExternalAiAccountStorageSettings() {
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string }>>([]);
  const [hasDataById, setHasDataById] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pendingClear, setPendingClear] = useState<{ id: string; name: string } | null>(null);
  const [clearTyped, setClearTyped] = useState("");
  const [sizeById, setSizeById] = useState<Record<string, number>>({});
  const refreshStatuses = async (list: Array<{ id: string; name: string }>) => {
    const next: Record<string, boolean> = {};
    await Promise.all(list.map(async (account) => {
      try {
        const status = await window.electronAPI?.externalAiAccountStorageStatus?.(account.id);
        next[account.id] = status ? !!status.hasData : true;
        const bytes = status?.bytes;
        if (typeof bytes === "number" && bytes >= 0) setSizeById((current) => ({ ...current, [account.id]: bytes }));
      } catch { next[account.id] = true; }
    }));
    setHasDataById(next);
  };
  const refresh = async () => {
    try {
      const list = await window.electronAPI?.externalAiListAccounts?.();
      const mapped = Array.isArray(list) ? list.map((account) => ({ id: account.id, name: account.name })) : [];
      setAccounts(mapped);
      setError("");
      void refreshStatuses(mapped);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load External AI accounts."); }
  };
  useEffect(() => { void refresh(); }, []);
  const requestClear = (account: { id: string; name: string }) => {
    if (!hasDataById[account.id] && hasDataById[account.id] !== undefined) return;
    setPendingClear(account); setClearTyped(""); setError(""); setMessage("");
  };
  const cancelClear = () => { if (!busyId) { setPendingClear(null); setClearTyped(""); } };
  const confirmClear = async () => {
    if (!pendingClear || clearTyped !== CLEAR_STORAGE_PHRASE || busyId) return;
    const account = pendingClear;
    setBusyId(account.id); setMessage(""); setError("");
    try {
      if (account.id === "*") {
        const all = await window.electronAPI?.externalAiClearAllStorage?.();
        if (!all?.ok) throw new Error(all?.failed?.length ? `Could not clear: ${all.failed.join(", ")}.` : "The storage could not be cleared.");
        setMessage(`Cleared website data for ${all.clearedAccounts} account(s). Account names and tab lists were kept.`);
        setPendingClear(null); setClearTyped("");
        await refresh();
        return;
      }
      const result = await window.electronAPI?.externalAiClearAccountStorage?.(account.id);
      if (!result?.ok) throw new Error("The account storage could not be cleared.");
      setHasDataById((current) => ({ ...current, [account.id]: false }));
      setMessage(`Cleared ${account.name}: cookies, local and session storage, IndexedDB, Cache Storage, service workers and HTTP cache. Its tab list and account identity were preserved.`);
      setPendingClear(null); setClearTyped("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not clear this account's storage."); }
    finally { setBusyId(null); }
  };
  return (
    <>
      <Section icon={<ShieldCheck size={14} />} title="External AI account storage" description="Clear website data for one External AI browser account at a time. This does not affect MARGYN's internal API Providers or any other External AI account.">
        {accounts.length ? <div className="space-y-1.5">{accounts.map((account) => {
          const hasData = hasDataById[account.id] !== false;
          return (
            <div key={account.id} className="flex items-center gap-2 rounded-lg border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-2.5 py-2">
              <div className="min-w-0 flex-1"><div className="truncate text-[11px] font-semibold text-[var(--mg-text)]">{account.name}</div><div className="text-[9px] text-[var(--mg-muted)]">{hasData ? (sizeById[account.id] !== undefined ? `About ${formatStorageSize(sizeById[account.id])} on this computer` : "Website data stored") : "No cookies or website storage detected"}</div></div>
              <Btn variant="soft" disabled={!!busyId || !hasData} className={cx(!hasData && "opacity-40")} onClick={() => requestClear(account)}>{busyId === account.id ? <Spinner /> : <Trash2 size={12} />}Clear cookies & storage</Btn>
            </div>
          );
        })}</div> : <p className="text-[10px] text-[var(--mg-muted)]">No External AI accounts have been created yet.</p>}
        <div className="flex items-center gap-2"><Btn variant="soft" onClick={() => void refresh()} disabled={!!busyId}><RefreshCw size={12} />Refresh list</Btn>{accounts.length > 0 && <Btn variant="soft" disabled={!!busyId} onClick={() => requestClear({ id: "*", name: "all accounts" })}><Trash2 size={12} />Clear all accounts’ storage</Btn>}</div>
        {message && <p role="status" className="text-[10px] leading-5 text-[var(--mg-muted)]">{message}</p>}
        {error && <p role="alert" className="text-[10px] text-rose-400">{error}</p>}
      </Section>
      {pendingClear && (
        <AiModalLayer onClose={busyId ? undefined : cancelClear} closeOnBackdrop={!busyId}>
          <div role="dialog" aria-modal="true" aria-labelledby="mg-clear-storage-title" className="w-full max-w-[min(100%,24rem)] rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-4 shadow-2xl">
            <div className="mb-3 flex items-start gap-2">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 text-rose-400"><Trash2 size={16} /></span>
              <div className="min-w-0 flex-1">
                <div id="mg-clear-storage-title" className="text-[13px] font-bold">Clear cookies & storage?</div>
                <p className="mt-1 text-[11px] leading-5 text-[var(--mg-muted)]">Clear cookies & storage for <bdi className="font-semibold text-[var(--mg-text)]">{pendingClear.name}</bdi> {pendingClear.id === "*" ? "? This signs out every website in every External AI account." : " only? This will sign out websites in this account. Other External AI accounts will not be affected."}</p>
              </div>
              <button type="button" onClick={cancelClear} disabled={!!busyId} className="rounded-lg p-1.5 text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)]" aria-label="Close">×</button>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="mg-clear-storage-phrase" className="block text-[10px] font-semibold uppercase tracking-[.12em] text-[var(--mg-muted)]">Type this exact phrase to confirm</label>
              <div className="rounded-lg border border-[var(--mg-border)] bg-[var(--mg-bg)] px-3 py-2 font-mono text-[12px] font-bold tracking-wide text-[var(--mg-text)] select-all">{CLEAR_STORAGE_PHRASE}</div>
              <Input id="mg-clear-storage-phrase" autoFocus autoComplete="off" spellCheck={false} value={clearTyped} onChange={(event) => setClearTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && clearTyped === CLEAR_STORAGE_PHRASE && !busyId) void confirmClear(); if (event.key === "Escape" && !busyId) cancelClear(); }} placeholder={CLEAR_STORAGE_PHRASE} className="h-10 font-mono tracking-wide" disabled={!!busyId} />
              <p className={cx("text-[10px]", clearTyped === CLEAR_STORAGE_PHRASE ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--mg-muted)]")}>{clearTyped === CLEAR_STORAGE_PHRASE ? "Confirmation phrase matches." : "The action stays locked until the exact phrase matches."}</p>
            </div>
            <div className="mt-3 flex gap-2">
              <Btn variant="soft" onClick={cancelClear} disabled={!!busyId} className="flex-1">Cancel</Btn>
              <Btn variant="danger" onClick={() => void confirmClear()} disabled={!!busyId || clearTyped !== CLEAR_STORAGE_PHRASE} className="flex-1 border border-red-500/25 bg-red-600 text-white hover:bg-red-700 disabled:opacity-40">{busyId ? <Spinner /> : <Trash2 size={12} />}{busyId ? "Clearing…" : "Clear storage"}</Btn>
            </div>
          </div>
        </AiModalLayer>
      )}
    </>
  );
}

export function AiSettingsView() {
  const ai = useAi();
  const [providerBusy, setProviderBusy] = useState<string | null>(null);
  const [providerError, setProviderError] = useState("");
  const [dbInfo, setDbInfo] = useState<DbInfo | null>(null);
  const [dbCounts, setDbCounts] = useState<AiCounts | null>(null);
  const [dbBusy, setDbBusy] = useState(false);
  const [dbMessage, setDbMessage] = useState("");
  const [profileDraft, setProfileDraft] = useState({
    firstName: ai.settings.userFirstName || "",
    lastName: ai.settings.userLastName || "",
  });
  const [profileSaved, setProfileSaved] = useState(false);
  const quiz = ai.settings.quizDefaults;
  const [genDraft, setGenDraft] = useState({
    language: ai.settings.language || "Persian",
    quizLanguage: quiz.language || "Persian",
    studentName: ai.settings.lessonDefaults.studentName || "",
    teachingStyle: ai.settings.lessonDefaults.teachingStyle,
    depth: ai.settings.lessonDefaults.depth,
    lessonTemplate: "",
    quizTemplate: "",
  });
  const [genSaved, setGenSaved] = useState(false);
  const templates = ai.templates;
  const lessonTemplateId = getDefaultTemplateId("lesson", ai.settings);
  const quizTemplateId = getDefaultTemplateId("quiz", ai.settings);

  // Keep generation-defaults draft in sync when settings arrive/change from outside.
  React.useEffect(() => {
    setGenDraft({
      language: ai.settings.language || "Persian",
      quizLanguage: ai.settings.quizDefaults.language || "Persian",
      studentName: ai.settings.lessonDefaults.studentName || "",
      teachingStyle: ai.settings.lessonDefaults.teachingStyle,
      depth: ai.settings.lessonDefaults.depth,
      lessonTemplate: lessonTemplateId,
      quizTemplate: quizTemplateId,
    });
  }, [ai.settings.language, ai.settings.quizDefaults.language, ai.settings.lessonDefaults.studentName, ai.settings.lessonDefaults.teachingStyle, ai.settings.lessonDefaults.depth, lessonTemplateId, quizTemplateId]);

  React.useEffect(() => {
    setProfileDraft({
      firstName: ai.settings.userFirstName || "",
      lastName: ai.settings.userLastName || "",
    });
  }, [ai.settings.userFirstName, ai.settings.userLastName]);

  const saveProfile = async () => {
    const first = profileDraft.firstName.trim();
    if (!first) {
      ai.notify("First name is required.", "bad");
      return;
    }
    await ai.updateSettings({
      userFirstName: first,
      userLastName: profileDraft.lastName.trim(),
      // Keep lesson studentName in sync so prompts pick up the profile name
      lessonDefaults: { studentName: first },
    });
    setProfileSaved(true);
    window.setTimeout(() => setProfileSaved(false), 1800);
  };

  const saveGenerationDefaults = async () => {
    await ai.updateSettings({
      language: genDraft.language.trim() || "Persian",
      lessonDefaults: {
        teachingStyle: genDraft.teachingStyle,
        depth: genDraft.depth,
        studentName: genDraft.studentName.trim(),
      },
      quizDefaults: { language: genDraft.quizLanguage.trim() || "Persian" },
      defaultTemplate: {
        lesson: genDraft.lessonTemplate || undefined,
        quiz: genDraft.quizTemplate || undefined,
      },
    });
    setGenSaved(true);
    window.setTimeout(() => setGenSaved(false), 1800);
  };

  const updateQuiz = (patch: Partial<typeof quiz>) => {
    void ai.updateSettings({ quizDefaults: patch });
  };
  const setQuizCount = (count: number) => {
    const target = Math.max(1, Math.min(40, Math.round(count || 1)));
    updateQuiz({ questionCount: target, difficultyDistribution: resizeMix(target, quiz.difficultyDistribution) });
  };
  const setDifficulty = (level: Difficulty, value: number) => {
    const next = { ...quiz.difficultyDistribution, [level]: Math.max(0, Math.min(40, Math.round(value))) };
    const total = DIFFICULTIES.reduce((sum, d) => sum + next[d], 0);
    if (total <= 40) updateQuiz({ questionCount: Math.max(1, total), difficultyDistribution: total ? next : resizeMix(1, next) });
  };

  const toggleProvider = async (providerId: string, enabled: boolean) => {
    setProviderBusy(providerId); setProviderError("");
    try {
      await setProviderEnabled(providerId, enabled);
      await ai.refreshProviders();
      await ai.updateSettings({ providerAvailability: { [providerId]: enabled }, ...(!enabled && ai.settings.preferredProvider === providerId ? { preferredProvider: null } : {}) });
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : "Could not update provider availability.");
    } finally { setProviderBusy(null); }
  };

  const refreshDbInfo = async () => {
    const bridge = typeof window !== "undefined" ? window.electronAPI : undefined;
    if (!bridge?.aidbInfo) return;
    try {
      const envelope = await bridge.aidbInfo() as any;
      if (!envelope?.ok) throw new Error(envelope?.error?.message || "Could not read AI database status.");
      setDbInfo(envelope.data as DbInfo);
    } catch (error) { setDbMessage(error instanceof Error ? error.message : "Could not read AI database status."); }
  };

  const refreshDbCounts = async () => {
    try { setDbCounts(await aiStore.counts()); }
    catch { setDbCounts(null); }
  };
  React.useEffect(() => { void refreshDbInfo(); void refreshDbCounts(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const createBackup = async () => {
    const bridge = typeof window !== "undefined" ? window.electronAPI : undefined;
    if (!bridge?.aidbBackup) { setDbMessage("Database backup is available in the MARGYN desktop app."); return; }
    setDbBusy(true); setDbMessage("");
    try {
      const envelope = await bridge.aidbBackup() as any;
      if (!envelope?.ok) throw new Error(envelope?.error?.message || "Database backup failed.");
      const path = String(envelope.data?.path || "");
      setDbMessage(path ? `Backup created: ${path.split(/[\\/]/).pop()}` : "AI database backup created.");
      await refreshDbInfo();
    } catch (error) { setDbMessage(error instanceof Error ? error.message : "Database backup failed."); }
    finally { setDbBusy(false); }
  };


  return (
    <div className="space-y-2.5 p-3">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2 min-w-0">
          <Settings2 size={15} className="shrink-0 text-[var(--mg-accent)]" />
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[var(--mg-text)]">AI settings</div>
            <div className="text-[10px] text-[var(--mg-muted)]">Profile, chats, lessons & quizzes</div>
          </div>
        </div>
      </div>

      <Section icon={<UserRound size={14} />} title="Your profile" description="Used when the assistant addresses you in chat and lessons. First name is required.">
        <div className="grid grid-cols-2 gap-2">
          <Field label="First name" hint="Required">
            <Input
              value={profileDraft.firstName}
              onChange={(e) => setProfileDraft((d) => ({ ...d, firstName: e.target.value }))}
              placeholder="e.g. Daniel"
              required
            />
          </Field>
          <Field label="Last name" hint="Optional">
            <Input
              value={profileDraft.lastName}
              onChange={(e) => setProfileDraft((d) => ({ ...d, lastName: e.target.value }))}
              placeholder="e.g. Miller"
            />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Btn variant="primary" onClick={() => void saveProfile()}>
            <Save size={13} />{profileSaved ? "Saved" : "Save profile"}
          </Btn>
        </div>
      </Section>

      <Section icon={<MessagesSquare size={14} />} title="Chat management" description="Select conversations to delete, or clear everything. This only affects AI chats — lessons and quizzes stay intact.">
        <ChatCleanupPanel />
      </Section>

      <ExternalAiAccountStorageSettings />

      <Section icon={<ShieldCheck size={14} />} title="Memory, context & cloud data" description="Manage MARGYN-local AI data and provider-side files/caches where the official API supports real deletion.">
        <AIDataManagement />
      </Section>

      <Section icon={<SlidersHorizontal size={14} />} title="Generation defaults">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Lesson language">
            <Input value={genDraft.language} onChange={(e) => setGenDraft((d) => ({ ...d, language: e.target.value }))} placeholder="Persian" />
          </Field>
          <Field label="Quiz language">
            <Input value={genDraft.quizLanguage} onChange={(e) => setGenDraft((d) => ({ ...d, quizLanguage: e.target.value }))} placeholder="Persian" />
          </Field>
          <Field label="Student name" hint="Used as the default name in lesson prompts">
            <Input value={genDraft.studentName} onChange={(e) => setGenDraft((d) => ({ ...d, studentName: e.target.value }))} placeholder="Enter the learner's name" />
          </Field>
          <div className="hidden sm:block" />
          <Field label="Default lesson prompt">
            <Select value={genDraft.lessonTemplate} onChange={(e) => setGenDraft((d) => ({ ...d, lessonTemplate: e.target.value }))}>
              {templates.lesson.map((tpl) => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}
            </Select>
          </Field>
          <Field label="Default quiz prompt">
            <Select value={genDraft.quizTemplate} onChange={(e) => setGenDraft((d) => ({ ...d, quizTemplate: e.target.value }))}>
              {templates.quiz.map((tpl) => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}
            </Select>
          </Field>
          <Field label="Teaching style">
            <Select value={genDraft.teachingStyle} onChange={(e) => setGenDraft((d) => ({ ...d, teachingStyle: e.target.value }))}>
              {TEACHING_STYLES.map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
            </Select>
          </Field>
          <Field label="Explanation depth">
            <Select value={genDraft.depth} onChange={(e) => setGenDraft((d) => ({ ...d, depth: e.target.value }))}>
              <option value="concise">Concise</option>
              <option value="standard">Standard</option>
              <option value="deep">Deep</option>
              <option value="comprehensive">Comprehensive</option>
            </Select>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Btn variant="primary" onClick={() => void saveGenerationDefaults()}>
            <Save size={13} />{genSaved ? "Saved" : "Save defaults"}
          </Btn>
          <Btn variant="soft" onClick={() => ai.openTemplates("lesson")}><BookOpen size={13} />Lesson prompts</Btn>
          <Btn variant="soft" onClick={() => ai.openTemplates("quiz")}><ClipboardList size={13} />Quiz prompts</Btn>
        </div>
      </Section>

      <Section
        icon={<ImageIcon size={14} />}
        title="PDF page images"
        description="One global preference for AI source material. It applies to Lesson, Quiz and PDF-reference chats and is saved in the local AI database."
      >
        <Toggle
          checked={ai.settings.sendPageImages === true}
          onChange={(enabled) => void ai.updateSettings({ sendPageImages: enabled })}
          label="Send PDF page images to AI"
          hint="Off by default. When enabled, each selected PDF page is attached alongside its extracted text when the selected model supports images (maximum 6 pages per request). Text-only models still receive selectable text; scanned/image-only pages require a vision-capable model. When off, no PDF page images are sent."
        />
      </Section>

      <Section icon={<ClipboardList size={14} />} title="Quiz defaults">
        <Field label="Exam style">
          <Input value={quiz.examStyle} onChange={(e) => updateQuiz({ examStyle: e.target.value })} placeholder="e.g. National entrance exam" />
        </Field>
        <div>
          <div className="mb-1.5 text-[11px] font-medium text-[var(--mg-muted)]">Question count</div>
          <div className="flex flex-wrap gap-1.5">
            {COUNT_PRESETS.map((count) => (
              <button key={count} type="button" aria-pressed={quiz.questionCount === count} onClick={() => setQuizCount(count)}
                className={cx("min-w-9 rounded-md border px-2.5 py-1 text-[12px] font-medium", quiz.questionCount === count ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/.16)] text-[var(--mg-accent)]" : "border-[var(--mg-border)] bg-[var(--mg-bg)] text-[var(--mg-muted)] hover:text-[var(--mg-text)]")}>{count}</button>
            ))}
            <Input type="number" min={1} max={40} value={quiz.questionCount} onChange={(e) => { const value = e.currentTarget.valueAsNumber; if (Number.isFinite(value)) setQuizCount(value); }} className="w-16 text-center tabular-nums" />
          </div>
        </div>
        <div>
          <div className="mb-1.5 text-[11px] font-medium text-[var(--mg-muted)]">Difficulty mix</div>
          <div className="grid grid-cols-5 gap-1">
            {DIFFICULTIES.map((level) => (
              <div key={level} className="rounded-lg border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-1 py-1.5 text-center">
                <div className="truncate text-[9px] text-[var(--mg-muted)]" title={DIFFICULTY_LABEL[level]}>{DIFFICULTY_LABEL[level].split(" ")[0]}</div>
                <div className="mt-0.5 flex items-center justify-center gap-0.5">
                  <button type="button" aria-label={`Fewer ${level}`} onClick={() => setDifficulty(level, quiz.difficultyDistribution[level] - 1)} disabled={quiz.difficultyDistribution[level] <= 0} className="rounded px-1 text-[var(--mg-muted)] disabled:opacity-30">−</button>
                  <span className="w-4 text-[12px] font-semibold tabular-nums text-[var(--mg-text)]">{quiz.difficultyDistribution[level]}</span>
                  <button type="button" aria-label={`More ${level}`} onClick={() => setDifficulty(level, quiz.difficultyDistribution[level] + 1)} disabled={quiz.questionCount >= 40} className="rounded px-1 text-[var(--mg-muted)] disabled:opacity-30">+</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Section>

      <Section
        icon={<Plug size={14} />}
        title="Active Provider"
        description="Primary provider and model for lesson, quiz and chat — plus failover order when a route hits its limit."
      >
        <ActiveProviderHub compact />
        <Btn variant="soft" onClick={() => ai.goTab("providers")}><KeyRound size={13} />Manage providers & keys</Btn>
      </Section>

      <PersonalKeyMagazine />

      <Section icon={<ShieldCheck size={14} />} title="Project export" description="Choose whether AI content is bundled when you export a project file.">
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-2.5 py-2">
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-[var(--mg-text)]">Include AI data in project exports</div>
            <div className="text-[10px] text-[var(--mg-muted)]">Lessons, quizzes and templates travel with the project file</div>
          </div>
          <Toggle
            checked={!!ai.settings.persistence.includeInProject}
            onChange={(value) => void ai.updateSettings({ persistence: { includeInProject: value } })}
            label="Include AI data in exports"
          />
        </div>
      </Section>

      <Section icon={<Database size={14} />} title="Saved library & database">
        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-lg bg-[var(--mg-surface-2)] px-2.5 py-2">
            <div className="text-[10px] text-[var(--mg-muted)]">Lessons & quizzes</div>
            <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--mg-text)]">
              {dbCounts ? `${dbCounts.results.saved} saved · ${dbCounts.results.temp} temp` : "—"}
            </div>
          </div>
          <div className="rounded-lg bg-[var(--mg-surface-2)] px-2.5 py-2">
            <div className="text-[10px] text-[var(--mg-muted)]">Templates</div>
            <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--mg-text)]">
              {dbCounts ? `${dbCounts.templates.saved} saved · ${dbCounts.templates.temp} temp` : "—"}
            </div>
          </div>
          <div className="rounded-lg bg-[var(--mg-surface-2)] px-2.5 py-2">
            <div className="text-[10px] text-[var(--mg-muted)]">AI database</div>
            <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--mg-text)]">
              {dbInfo ? `${((dbInfo.size || 0) / (1024 * 1024)).toFixed(2)} MB` : "—"}
            </div>
          </div>
          <div className="rounded-lg bg-[var(--mg-surface-2)] px-2.5 py-2">
            <div className="text-[10px] text-[var(--mg-muted)]">Backups</div>
            <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--mg-text)]">
              {dbInfo ? (dbInfo.backups?.length || 0) : "—"}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Btn variant="soft" onClick={() => ai.goTab("library")}><BookOpen size={13} />Open Saved</Btn>
          <Btn variant="soft" onClick={() => { void refreshDbCounts(); void refreshDbInfo(); }}><RefreshCw size={13} />Refresh</Btn>
          <Btn variant="primary" onClick={() => void createBackup()} disabled={dbBusy}>{dbBusy ? <Spinner /> : <Save size={13} />}Backup DB</Btn>
        </div>
        {dbInfo?.backups?.[0] && <p className="text-[10px] text-[var(--mg-muted)]">Latest: <code className="text-[10px]">{dbInfo.backups[0]}</code></p>}
        {dbMessage && <p role="status" className="text-[10.5px] text-[var(--mg-muted)]">{dbMessage}</p>}
      </Section>

      <BackupPanel compact scope="panel" />
    </div>
  );
}
