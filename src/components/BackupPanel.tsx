"use client";

import React, { useState } from "react";
import { LockKeyhole, ShieldAlert, X } from "lucide-react";
import { saveDb, prepareDatabaseForReset, resumeDatabaseAfterResetFailure } from "@/db";
import { flushAiDb, prepareAiDbForReset, resumeAiDbAfterResetFailure } from "@/db/aiDb";
import ModalPortal from "@/components/ModalPortal";
import { AiModalLayer } from "@/components/ai/ui";

const MIN_PASSPHRASE = 8;

function readLocalStorage(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i);
    if (key !== null) out[key] = window.localStorage.getItem(key) ?? "";
  }
  return out;
}
function writeLocalStorage(data: Record<string, string>) {
  window.localStorage.clear();
  for (const [key, value] of Object.entries(data)) window.localStorage.setItem(key, value);
}

type ConfirmKind = "restore" | null;

/**
 * Full-application backup and restore.
 * `scope="app"`  → confirm dialogs cover the whole application (global Settings).
 * `scope="panel"` → confirm dialogs stay inside the AI Assistant panel.
 */
export default function BackupPanel({
  compact = false,
  scope = "app",
}: {
  compact?: boolean;
  scope?: "app" | "panel";
}) {
  const [passphrase, setPassphrase] = useState("");
  const [unencrypted, setUnencrypted] = useState(false);
  const [busy, setBusy] = useState<"" | "export" | "import">("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<ConfirmKind>(null);

  const run = async (kind: "export" | "import", task: () => Promise<void>) => {
    setBusy(kind); setMessage(""); setError("");
    try { await task(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The backup operation failed."); }
    finally { setBusy(""); }
  };

  const doExport = () => run("export", async () => {
    const api = window.electronAPI;
    if (!api?.exportBackup) throw new Error("Backup is available in the MARGYN desktop app.");
    await saveDb(true);
    await flushAiDb(true);
    const result = await api.exportBackup({ passphrase, unencrypted, localStorage: readLocalStorage() });
    if (result.canceled) return;
    if (!result.ok) throw new Error(result.error || "The backup could not be written.");
    setMessage([`Backup saved${result.encrypted === false ? " without encryption" : " (encrypted)"}: ${result.files} files and ${result.accounts} External AI account(s).`, ...(result.warnings || [])].join(" "));
  });

  const requestExport = () => {
    setError(""); setMessage("");
    if (!unencrypted && passphrase.length < MIN_PASSPHRASE) {
      setError(`Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
      return;
    }
    void doExport();
  };

  const doImport = () => run("import", async () => {
    const api = window.electronAPI;
    if (!api?.importBackup) throw new Error("Restore is available in the MARGYN desktop app.");
    const result = await api.importBackup({ passphrase });
    if (result.canceled) return;
    if (!result.ok) throw new Error(result.error || "The backup could not be restored.");
    const previous = readLocalStorage();
    let corePrepared = false;
    let aiPrepared = false;
    try {
      await prepareDatabaseForReset();
      corePrepared = true;
      await prepareAiDbForReset();
      aiPrepared = true;
      writeLocalStorage(result.localStorage || {});
      await api.restartForRestore();
    } catch (reason) {
      writeLocalStorage(previous);
      await api.cancelRestore();
      if (aiPrepared) resumeAiDbAfterResetFailure();
      if (corePrepared) await resumeDatabaseAfterResetFailure();
      throw reason;
    }
  });

  const requestImport = () => {
    setError(""); setMessage("");
    setConfirm("restore");
  };

  const closeConfirm = () => { if (!busy) setConfirm(null); };

  const confirmPanel = confirm ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mg-backup-confirm-title"
      className="w-full max-w-[min(100%,26rem)] rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-4 text-[var(--mg-text)] shadow-2xl"
    >
      <div className="mb-3 flex items-start gap-2.5">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 text-rose-400">
          <ShieldAlert size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div id="mg-backup-confirm-title" className="text-[13px] font-bold">
            Restore from backup?
          </div>
          <p className="mt-1.5 text-[11px] leading-5 text-[var(--mg-muted)]">
            Restoring replaces ALL current MARGYN data with the backup, then restarts the app. Current data is set aside in a pre-restore folder.
          </p>
        </div>
        <button type="button" onClick={closeConfirm} disabled={!!busy} className="rounded-lg p-1.5 text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)]" aria-label="Close">
          <X size={14} />
        </button>
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" autoFocus onClick={closeConfirm} disabled={!!busy}
          className="flex-1 rounded-xl border border-[var(--mg-border)] px-3 py-2 text-[11px] text-[var(--mg-muted)] hover:bg-[var(--mg-surface-2)] disabled:opacity-40">
          Cancel
        </button>
        <button
          type="button"
          disabled={!!busy}
          onClick={() => { setConfirm(null); void doImport(); }}
          className="flex-1 rounded-xl bg-rose-600 px-3 py-2 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
        >
          {busy ? "Restoring…" : "Restore & restart"}
        </button>
      </div>
    </div>
  ) : null;

  const button = "rounded-lg border border-nm-accent/30 bg-nm-accent/10 px-4 py-2 text-xs font-semibold text-nm-accent hover:bg-nm-accent/20 disabled:opacity-50";
  const passphraseReady = passphrase.length >= MIN_PASSPHRASE;

  return (
    <section className={`relative bg-nm-panel border border-nm-edge ${compact ? "rounded-xl p-3" : "rounded-2xl p-6"}`} aria-label="Backup and restore">
      <h2 className={`font-semibold text-nm-text mb-1 ${compact ? "text-xs" : "text-base"}`}>Backup &amp; Restore (all app data)</h2>
      <p className="text-[11px] leading-5 text-nm-dim mb-3">
        One JSON file with your databases, settings, saved documents, API keys, and External AI accounts including website cookies and stored site data.
        Exporting closes open External AI pages, so send or copy any unsent text first.
      </p>

      <div className="mb-3 space-y-1.5">
        <label htmlFor="mg-backup-passphrase" className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[.1em] text-nm-muted">
          <LockKeyhole size={11} />
          Encryption passphrase
        </label>
        <input
          id="mg-backup-passphrase"
          type="password"
          value={passphrase}
          disabled={!!busy}
          autoComplete="new-password"
          spellCheck={false}
          onChange={(e) => { setPassphrase(e.target.value); if (error) setError(""); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !busy) requestExport(); }}
          placeholder="At least 8 characters for encrypted backups"
          aria-label="Backup passphrase"
          aria-describedby="mg-backup-passphrase-hint"
          className="w-full max-w-sm rounded-lg border border-nm-edge bg-nm-deep px-3 py-2 text-xs text-nm-text block outline-none focus:border-[var(--mg-accent)] disabled:cursor-not-allowed disabled:opacity-50"
        />
        <p id="mg-backup-passphrase-hint" className="text-[10px] leading-4 text-nm-dim max-w-md">
          Used to encrypt backups and unlock encrypted restores. The checkbox below affects export only. MARGYN cannot recover a lost passphrase.
        </p>
        <label htmlFor="mg-backup-unencrypted" className="mt-2 flex items-start gap-2 text-[11px] text-nm-muted">
          <input
            id="mg-backup-unencrypted"
            type="checkbox"
            checked={unencrypted}
            disabled={!!busy}
            onChange={(event) => { setUnencrypted(event.target.checked); if (error) setError(""); }}
            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--mg-accent)]"
          />
          <span>Save backup without a password (not encrypted)</span>
        </label>
        {unencrypted && (
          <p className="ml-5 max-w-md text-[10px] leading-4 text-rose-400">
            Warning: this file can be opened and read by anyone who gets it. It includes API keys, cookies, and External AI sign-in data. Keep it somewhere private.
          </p>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={!!busy} onClick={requestExport}>
          {busy === "export" ? "Exporting…" : "Export all data"}
        </button>
        <button type="button" className={button} disabled={!!busy} onClick={requestImport}>
          {busy === "import" ? "Restoring…" : "Restore from backup"}
        </button>
      </div>

      {!unencrypted && !passphraseReady && !error && (
        <p className="mt-2 text-[10px] text-nm-dim">
          Enter a passphrase of at least {MIN_PASSPHRASE} characters, or select the password-free option above.
        </p>
      )}
      {message && <p role="status" className="mt-2 text-[11px] text-nm-muted">{message}</p>}
      {error && <p role="alert" className="mt-2 text-[11px] text-rose-400">{error}</p>}

      {confirm && scope === "app" && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[3px]"
            onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) closeConfirm(); }}
          >
            {confirmPanel}
          </div>
        </ModalPortal>
      )}
      {confirm && scope === "panel" && (
        <AiModalLayer onClose={busy ? undefined : closeConfirm} closeOnBackdrop={!busy}>
          {confirmPanel}
        </AiModalLayer>
      )}
    </section>
  );
}
