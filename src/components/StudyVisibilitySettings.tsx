"use client";

import React, { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, LockKeyhole, ShieldCheck, X } from "lucide-react";
import Typography from "@/typography";
import ModalPortal from "./ModalPortal";
import { getSetting, setSetting } from "@/db";
import {
  createStudyVisibilityPasswordRecord,
  STUDY_VISIBILITY_ENABLED_KEY,
  STUDY_VISIBILITY_PASSWORD_KEY,
  validateStudyVisibilityPassword,
  verifyStudyVisibilityPassword,
} from "@/lib/studyVisibilityGuard";

type DialogMode = "setup" | "enable" | "change" | null;

export default function StudyVisibilitySettings() {
  const [enabled, setEnabled] = useState(false);
  const [hasPassword, setHasPassword] = useState(false);
  const [mode, setMode] = useState<DialogMode>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    Promise.all([
      getSetting(STUDY_VISIBILITY_ENABLED_KEY),
      getSetting(STUDY_VISIBILITY_PASSWORD_KEY),
    ]).then(async ([savedEnabled, passwordRecord]) => {
      if (!live) return;
      const validPassword = typeof passwordRecord === "string" && passwordRecord.startsWith("pbkdf2-sha256$");
      setHasPassword(validPassword);
      const active = savedEnabled === "true" && validPassword;
      setEnabled(active);
      if (savedEnabled === "true" && !validPassword) await setSetting(STUDY_VISIBILITY_ENABLED_KEY, "false");
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!mode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) closeDialog();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // closeDialog is deliberately local to the active modal lifecycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, busy]);

  const publish = (next: boolean) => {
    window.dispatchEvent(new CustomEvent("margyn-study-visibility-change", { detail: { enabled: next } }));
  };

  const closeDialog = (force = false) => {
    if (busy && !force) return;
    setMode(null);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError("");
    setShowPasswords(false);
  };

  const requestEnable = () => {
    setError("");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setMode(hasPassword ? "enable" : "setup");
  };

  const toggleEnabled = async () => {
    if (enabled) {
      setBusy(true);
      try {
        await setSetting(STUDY_VISIBILITY_ENABLED_KEY, "false");
        setEnabled(false);
        publish(false);
      } catch {
        setError("Could not save this setting. Please try again.");
      } finally { setBusy(false); }
    } else requestEnable();
  };

  const submitDialog = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !mode) return;
    setError("");
    setBusy(true);
    try {
      const record = await getSetting(STUDY_VISIBILITY_PASSWORD_KEY);
      if (mode === "enable") {
        if (!(await verifyStudyVisibilityPassword(currentPassword, record))) {
          setError("The password is incorrect. There is no password recovery option.");
          return;
        }
        await setSetting(STUDY_VISIBILITY_ENABLED_KEY, "true");
        setEnabled(true);
        publish(true);
        closeDialog(true);
        return;
      }

      if (mode === "change" && !(await verifyStudyVisibilityPassword(currentPassword, record))) {
        setError("The current password is incorrect.");
        return;
      }
      const validation = validateStudyVisibilityPassword(newPassword);
      if (validation) { setError(validation); return; }
      if (newPassword !== confirmPassword) { setError("The new passwords do not match."); return; }

      const nextRecord = await createStudyVisibilityPasswordRecord(newPassword);
      await setSetting(STUDY_VISIBILITY_PASSWORD_KEY, nextRecord);
      setHasPassword(true);
      if (mode === "setup") {
        await setSetting(STUDY_VISIBILITY_ENABLED_KEY, "true");
        setEnabled(true);
        publish(true);
      }
      closeDialog(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the protection password.");
    } finally { setBusy(false); }
  };

  const dialogTitle = mode === "setup" ? "Set your protection password" : mode === "enable" ? "Unlock page visibility" : "Change protection password";
  const inputType = showPasswords ? "text" : "password";

  return (
    <>
      <section className="mg-hover bg-nm-panel border border-nm-accent/25 rounded-2xl p-6">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-nm-accent/25 bg-nm-accent/10 text-nm-accent"><ShieldCheck size={20} /></div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <Typography variant="cardTitle" as="h2" className="text-nm-text">Study Protection</Typography>
                <Typography variant="caption" as="p" className="mt-1 text-nm-dim">Keep page numbers and page previews hidden by default.</Typography>
              </div>
              <button type="button" role="switch" aria-checked={enabled} onClick={() => void toggleEnabled()} disabled={busy}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${enabled ? "border-emerald-500/60 bg-emerald-500/20" : "border-nm-edge bg-nm-raise"}`}>
                <span className={`h-5 w-5 rounded-full shadow transition-transform ${enabled ? "translate-x-[24px] bg-emerald-500" : "translate-x-1 bg-nm-muted"}`} />
                <span className="sr-only">{enabled ? "Disable page visibility" : "Enable page visibility"}</span>
              </button>
            </div>
            <div className="mt-4 rounded-xl border border-nm-edge bg-nm-deep/60 p-4">
              <p className="text-[13px] leading-6 text-nm-muted">
                MARGYN is designed to reduce study anxiety caused by page counting and the pressure of watching how much work is left. By default, the reader hides page numbers and page previews so you can stay focused on understanding the material rather than measuring your progress.
              </p>
              <p className="mt-2 text-[13px] leading-6 text-nm-muted">
                When you deliberately want them, you can unlock page visibility. The reader will then show the current PDF page number and a lightweight thumbnail strip containing the current page, up to two pages before it, and up to two pages after it.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[11px] text-nm-dim">
                {enabled ? <Eye size={14} className="text-emerald-500" /> : <EyeOff size={14} />}
                {enabled ? "Page numbers and thumbnails are visible in the Reader." : "Page numbers and thumbnails remain hidden."}
              </div>
              {hasPassword && <button type="button" onClick={() => { setError(""); setCurrentPassword(""); setNewPassword(""); setConfirmPassword(""); setMode("change"); }} className="inline-flex items-center gap-2 rounded-lg border border-nm-edge bg-nm-raise px-3 py-2 text-xs font-medium text-nm-text hover:border-nm-accent/40"><KeyRound size={14} />Change password</button>}
            </div>
            <p className="mt-3 text-[11px] leading-5 text-nm-dim">Password requirements: at least 8 characters, including an uppercase English letter, a lowercase English letter, and a number. The password is stored as a salted PBKDF2 hash. There is no reset, recovery, or forgotten-password option. Keep it somewhere safe.</p>
          </div>
        </div>
      </section>

      {mode && <ModalPortal>
        <div className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form role="dialog" aria-modal="true" aria-labelledby="study-visibility-dialog-title" onSubmit={submitDialog} className="w-full max-w-md rounded-2xl border border-nm-edge bg-nm-panel p-5 shadow-nm-float">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-nm-accent/10 text-nm-accent"><LockKeyhole size={19} /></div>
              <div className="min-w-0 flex-1"><h3 id="study-visibility-dialog-title" className="text-base font-semibold text-nm-text">{dialogTitle}</h3><p className="mt-1 text-xs text-nm-dim">This password protects the optional page-visibility feature.</p></div>
              <button type="button" onClick={() => closeDialog()} disabled={busy} aria-label="Close" className="rounded-lg p-2 text-nm-muted hover:bg-nm-raise"><X size={17} /></button>
            </div>
            {mode !== "setup" && <label className="mb-3 block text-xs font-medium text-nm-muted">{mode === "change" ? "Current password" : "Password"}<input autoFocus type={inputType} autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-nm-edge bg-nm-deep px-3 text-sm text-nm-text outline-none focus:border-nm-accent" /></label>}
            {mode !== "enable" && <>
              <label className="mb-3 block text-xs font-medium text-nm-muted">New password<input autoFocus={mode === "setup"} type={inputType} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-nm-edge bg-nm-deep px-3 text-sm text-nm-text outline-none focus:border-nm-accent" /></label>
              <label className="mb-2 block text-xs font-medium text-nm-muted">Confirm new password<input type={inputType} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-nm-edge bg-nm-deep px-3 text-sm text-nm-text outline-none focus:border-nm-accent" /></label>
              <button type="button" onClick={() => setShowPasswords((v) => !v)} className="mb-2 inline-flex items-center gap-1.5 text-[11px] text-nm-dim hover:text-nm-text">{showPasswords ? <EyeOff size={13} /> : <Eye size={13} />}{showPasswords ? "Hide passwords" : "Show passwords"}</button>
            </>}
            {mode === "enable" && <button type="button" onClick={() => setShowPasswords((v) => !v)} className="mb-2 inline-flex items-center gap-1.5 text-[11px] text-nm-dim hover:text-nm-text">{showPasswords ? <EyeOff size={13} /> : <Eye size={13} />}{showPasswords ? "Hide password" : "Show password"}</button>}
            {error && <p role="alert" className="mt-2 rounded-lg border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-xs text-rose-400">{error}</p>}
            <div className="mt-4 flex gap-2"><button type="button" onClick={() => closeDialog()} disabled={busy} className="flex-1 rounded-xl border border-nm-edge px-3 py-2.5 text-xs text-nm-muted">Cancel</button><button type="submit" disabled={busy || (mode === "enable" ? !currentPassword : !newPassword || !confirmPassword || (mode === "change" && !currentPassword))} className="flex-1 rounded-xl bg-nm-accent px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-40">{busy ? "Please wait…" : mode === "enable" ? "Unlock feature" : mode === "setup" ? "Set password & enable" : "Save new password"}</button></div>
          </form>
        </div>
      </ModalPortal>}
    </>
  );
}
