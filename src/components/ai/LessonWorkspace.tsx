"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Check, ChevronDown, Copy, Download, ClipboardCopy, Languages, Pencil, Plus, RefreshCw, Save, Sparkles, Square, Trash2, UserRound, Wand2 } from "lucide-react";
import { BUILTIN_TEMPLATES, FINAL_SYNTHESIS_TEMPLATE_ID, PRIVATE_MENTOR_TEMPLATE_ID, TEACHING_STYLES, TEMPLATE_VARS, blockingMissing, builtinsFor } from "@/ai/templates";
import { buildLessonRequest, pageRangeLabel, type LessonInputs } from "@/ai/promptBuilder";
import { askFollowUp, loadResultPageImages, loadSource, runLesson, snapshotMeta } from "@/ai/services";
import { candidateChain } from "@/ai/client";
import type { SourcePage } from "@/ai/types";
import { pageResultGroupId } from "@/ai/pageGroups";
import * as store from "@/db/ai";
import { useAi } from "./aiContext";
import { SourcePicker } from "./SourcePicker";
import { TemplatePicker } from "./TemplateManager";
import { MargynMark, Reveal } from "./reveal";
import { LessonDirContext } from "./Markdown";
import { FollowUpChat } from "./FollowUpChat";
import { ErrorBanner } from "./ErrorBanner";
import { download, useRunner, useThrottledText } from "./hooks";
import { beginGenJob, finishGenJob } from "@/ai/generationJobs";
import { Btn, Chip, Empty, Field, Input, Modal, Select, Spinner, TextArea } from "./ui";

const BLANK: LessonInputs = { teachingStyle: "university", studentName: "" };
const QUICK = [
  { key: "continue", label: "Continue" }, { key: "simpler", label: "Explain more simply" },
  { key: "deeper", label: "Go deeper" }, { key: "review", label: "Quick review" },
] as const;

type LessonVersion = store.AiResultRow & { scope?: string };
type FollowSection = { id: string; title: string; question: string; content: string; parentId: string; createdAt: number };

function titleFromText(text: string, fallback: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return fallback;
  return line.length > 72 ? `${line.slice(0, 72)}…` : line;
}


export function LessonWorkspace({ active }: { active: boolean }) {
  const ai = useAi();
  const tpls = ai.templates.lesson;
  const [tplId, setTplId] = useState<string>("");
  const [inputs, setInputs] = useState<LessonInputs>(() => ({
    ...BLANK,
    language: ai.settings.language || "Persian",
    studentName: ai.settings.lessonDefaults.studentName || "",
    teachingStyle: ai.settings.lessonDefaults.teachingStyle,
    depth: ai.settings.lessonDefaults.depth,
    responseLength: "medium",
  }));

  const activateVersion = useCallback((r: LessonVersion | null) => {
    if (!r) {
      setResult(null); setBody(""); setTitle(""); setEditing(false); setExpandedId(null);
      setFollowSections([]);
      setExpandedFollowId(null);
      return;
    }
    setResult(r);
    setBody(r.content ?? "");
    setTitle(r.title);
    setEditing(false);
    setExpandedId(r.id);
    // Restore follow-up Q&A cards from the persisted conversation for this result.
    void (async () => {
      try {
        const c = await store.getOrCreateConversation(r.id, r.filePath);
        const msgs = await store.getRecentMessages(c.id, 120);
        const sections: FollowSection[] = [];
        for (let i = 0; i < msgs.length; i++) {
          const m = msgs[i];
          if (m.role !== "user") continue;
          const question = (m.content || "").trim();
          let answer = "";
          let createdAt = m.createdAt;
          if (i + 1 < msgs.length && msgs[i + 1].role === "assistant") {
            answer = msgs[i + 1].content || "";
            createdAt = msgs[i + 1].createdAt || m.createdAt;
            i++;
          }
          if (!question || !answer) continue;
          sections.push({
            id: `fu_msg_${m.id}`,
            title: titleFromText(question, "Follow-up"),
            question,
            content: answer,
            parentId: r.id,
            createdAt,
          });
        }
        setFollowSections(sections);
        setExpandedFollowId(sections.length ? sections[sections.length - 1].id : null);
      } catch {
        setFollowSections([]);
      }
    })();
  }, []);

  const loadPageVersions = useCallback(async (filePath: string | null, page: number) => {
    if (!filePath || page < 1) {
      setVersions([]);
      setFollowSections([]);
      activateVersion(null);
      return;
    }
    const summaries = await store.listResults({ filePath, pageNumber: page, kind: "lesson", limit: 40 });
    // Oldest → newest so new generations stack downward.
    const ordered = [...summaries].sort((a, b) => a.createdAt - b.createdAt);
    const full: LessonVersion[] = [];
    for (const s of ordered) {
      const r = await store.getResult(s.id);
      if (r) full.push(r);
    }
    setVersions(full);
    if (full.length) {
      const latest = full[full.length - 1];
      activateVersion(latest);
      // Collapse older generations; only the latest starts expanded.
      setExpandedId(latest.id);
    } else {
      activateVersion(null);
    }
  }, [activateVersion]);

  const appliedDefaultTemplate = useRef(ai.settings.defaultTemplate.lesson);
  const [customPromptOpen, setCustomPromptOpen] = useState(false);
  const [customPromptName, setCustomPromptName] = useState("");
  const [customPromptBody, setCustomPromptBody] = useState("");
  const [savingCustomPrompt, setSavingCustomPrompt] = useState(false);
  const customPromptBodyRef = useRef<HTMLTextAreaElement>(null);
  const [stream, push, resetStream] = useThrottledText();
  const [versions, setVersions] = useState<LessonVersion[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [followSections, setFollowSections] = useState<FollowSection[]>([]);
  const [expandedFollowId, setExpandedFollowId] = useState<string | null>(null);
  /** Display direction for all study notes on this page (does not affect the prompt). */
  type NotesDir = "rtl" | "ltr" | "auto";
  const notesDirKey = `mg.lesson.notesDir:${ai.filePath || ""}:${ai.currentPage || 0}`;
  const readNotesDir = (raw: string | null): NotesDir =>
    raw === "ltr" || raw === "rtl" || raw === "auto" ? raw : "auto";
  const [notesDir, setNotesDir] = useState<NotesDir>(() => {
    try {
      return readNotesDir(localStorage.getItem(notesDirKey));
    } catch {
      return "auto";
    }
  });
  useEffect(() => {
    try {
      setNotesDir(readNotesDir(localStorage.getItem(notesDirKey)));
    } catch { /* ignore */ }
  }, [notesDirKey]);
  const setNotesDirPersist = (d: NotesDir) => {
    setNotesDir(d);
    try { localStorage.setItem(notesDirKey, d); } catch { /* ignore */ }
  };
  /** null = auto-detect from script (same behaviour as chat Auto). */
  const notesForceDir: "rtl" | "ltr" | null = notesDir === "auto" ? null : notesDir;
  const [result, setResult] = useState<store.AiResultRow | null>(null);
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [title, setTitle] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { run, cancel, busy, status, error, setError } = useRunner();

  useEffect(() => {
    const savedDefault = ai.settings.defaultTemplate.lesson;
    const changedDefault = appliedDefaultTemplate.current !== savedDefault;
    if (changedDefault) {
      appliedDefaultTemplate.current = savedDefault;
      if (savedDefault && tpls.some((t) => t.id === savedDefault)) { setTplId(savedDefault); return; }
    }
    if (tplId && tpls.some((t) => t.id === tplId)) return;
    const preferred = savedDefault && tpls.some((t) => t.id === savedDefault)
      ? savedDefault
      : tpls.some((t) => t.id === PRIVATE_MENTOR_TEMPLATE_ID)
        ? PRIVATE_MENTOR_TEMPLATE_ID
        : tpls[0]?.id ?? "";
    setTplId(preferred);
  }, [tpls, tplId, ai.settings.defaultTemplate.lesson]);
  useEffect(() => {
    setInputs((current) => ({
      ...current,
      language: ai.settings.language || "Persian",
      studentName: current.studentName?.trim()
        ? current.studentName
        : (ai.settings.lessonDefaults.studentName || ""),
      teachingStyle: ai.settings.lessonDefaults.teachingStyle,
      depth: ai.settings.lessonDefaults.depth,
    }));
  }, [ai.settings.language, ai.settings.lessonDefaults.studentName, ai.settings.lessonDefaults.teachingStyle, ai.settings.lessonDefaults.depth]);

  // open a saved lesson chosen in the Library
  useEffect(() => {
    const po = ai.pendingOpen;
    if (!po || po.kind !== "lesson") return;
    (async () => {
      const r = await store.getResult(po.id);
      if (r) {
        setVersions((prev) => {
          if (prev.some((v) => v.id === r.id)) return prev;
          return [...prev, r];
        });
        activateVersion(r);
        resetStream();
      }
      ai.clearPendingOpen();
    })().catch(() => ai.clearPendingOpen());
  }, [ai.pendingOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setConfirmDelete(false); }, [result?.id]);

  // Restore every lesson for the active (file, page), stacked oldest → newest.
  // Independent per page; never steals focus from an in-flight generation or
  // an explicit open from Saved.
  const pageScopeKey = `${ai.filePath ?? ""}::${ai.currentPage}`;
  const pageScopeRef = useRef(pageScopeKey);
  useEffect(() => {
    const scopeChanged = pageScopeRef.current !== pageScopeKey;
    pageScopeRef.current = pageScopeKey;
    if (ai.pendingOpen?.kind === "lesson") return;
    if (busy) return;
    let cancelled = false;
    (async () => {
      if (!ai.filePath || ai.currentPage < 1) {
        if (scopeChanged) {
          setVersions([]);
          setFollowSections([]);
          activateVersion(null);
          resetStream();
          setNote(null);
        }
        return;
      }
      await loadPageVersions(ai.filePath, ai.currentPage);
      if (cancelled) return;
      setFollowSections([]);
      setNote(null);
      resetStream();
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [pageScopeKey, ai.filePath, ai.currentPage, ai.pendingOpen, busy, loadPageVersions, activateVersion, resetStream]);

  const template = tpls.find((t) => t.id === tplId) ?? builtinsFor("lesson").find((t) => t.id === PRIVATE_MENTOR_TEMPLATE_ID) ?? BUILTIN_TEMPLATES[0];
  useEffect(() => {
    // Published even while hidden: audio export reads this page selection.
    if (!template) return;
    const resolved = ai.resolvePages();
    window.dispatchEvent(new CustomEvent("margyn-ai-bridge-context", { detail: {
      kind: "lesson", context: {
        filePath: ai.filePath,
        promptId: template.id, promptBody: template.body, promptName: template.name,
        settings: { language: inputs.language || ai.settings.language, studentName: inputs.studentName || "", teachingStyle: inputs.teachingStyle, depth: inputs.depth, responseLength: inputs.responseLength },
        sourceSelection: {
          ...ai.source,
          currentPage: ai.currentPage,
          totalPages: ai.totalPages,
          resolvedPages: resolved.pages,
          error: resolved.error || null,
        },
      },
    } }));
  }, [active, template?.id, template?.body, template?.name, inputs.language, inputs.studentName, inputs.teachingStyle, inputs.depth, inputs.responseLength, ai.settings.language, ai.filePath, ai.source, ai.currentPage, ai.totalPages, ai.resolvePages]);
  const set = (p: Partial<LessonInputs>) => setInputs((i) => ({ ...i, ...p }));
  const asksForLanguage = template.body.includes("{{language}}");
  const asksForStudentName = template.body.includes("{{student_name}}");
  const isSignatureTemplate = template.id === PRIVATE_MENTOR_TEMPLATE_ID || template.id === FINAL_SYNTHESIS_TEMPLATE_ID;
  const asksForTeachingStyle = (template.builtin && !isSignatureTemplate) || template.body.includes("{{teaching_style}}");

  const insertCustomVariable = (name: string) => {
    const el = customPromptBodyRef.current;
    const token = `{{${name}}}`;
    const start = el?.selectionStart ?? customPromptBody.length;
    const end = el?.selectionEnd ?? customPromptBody.length;
    const next = customPromptBody.slice(0, start) + token + customPromptBody.slice(end);
    setCustomPromptBody(next);
    requestAnimationFrame(() => {
      el?.focus();
      const pos = start + token.length;
      el?.setSelectionRange(pos, pos);
    });
  };

  const saveCustomPrompt = async () => {
    if (!customPromptName.trim() || !customPromptBody.trim() || savingCustomPrompt) return;
    setSavingCustomPrompt(true);
    try {
      const saved = await store.saveTemplate({
        id: "", kind: "lesson", name: customPromptName.trim(),
        description: "Custom lesson prompt", category: "Custom", body: customPromptBody.trim(),
      }, ai.scopeFor("templates"));
      await ai.reloadTemplates();
      setTplId(saved.id);
      setCustomPromptOpen(false);
      setCustomPromptName("");
      setCustomPromptBody("");
      ai.notify("Custom lesson prompt saved.", "ok");
    } catch {
      ai.notify("Could not save the custom prompt.", "bad");
    } finally {
      setSavingCustomPrompt(false);
    }
  };

  const gatherPages = useCallback(async (signal: AbortSignal, setStatus: (s: string) => void): Promise<SourcePage[]> => {
    if (ai.source.mode === "text") {
      const t = ai.source.text.trim();
      if (!t) throw Object.assign(new Error("Paste some text first."), { name: "Err" });
      return [{ page: 1, text: t }];
    }
    const r = ai.resolvePages();
    if (r.error || !r.pages.length) throw new Error(r.error || "Select at least one page.");
    if (!ai.filePath) throw new Error("Open a PDF first.");
    const lease = await ai.acquireDoc();
    try {
      const rc = ai.makeRunCtx(signal, { onStatus: setStatus });
      return (await loadSource(lease.doc, ai.filePath, r.pages, rc)).pages;
    } finally {
      lease.release();
    }
  }, [ai]);

  const generate = useCallback(async () => {
    const jobId = beginGenJob({
      kind: "lesson",
      label: `Lesson · ${ai.fileName || "text"} · p.${ai.currentPage || "—"}`,
      filePath: ai.filePath,
      page: ai.currentPage,
    });
    const out = await run(async (signal, setStatus) => {
      const requiredFields: string[] = [];
      const effectiveInputs = {
        ...inputs,
        language: (ai.settings.language || inputs.language || "Persian").trim() || "Persian",
        studentName: (inputs.studentName?.trim() || ai.settings.lessonDefaults.studentName || "").trim(),
      };
      if (template.body.includes("{{student_name}}") && !effectiveInputs.studentName) requiredFields.push("student_name");
      if ((template.id === PRIVATE_MENTOR_TEMPLATE_ID || template.id === FINAL_SYNTHESIS_TEMPLATE_ID) && !effectiveInputs.language) requiredFields.push("language");
      if (requiredFields.length) {
        const labels: Record<string, string> = { student_name: "student name", language: "output language" };
        throw new Error(`Complete the required fields: ${requiredFields.map((field) => labels[field] ?? field).join(", ")}.`);
      }
      const pages = await gatherPages(signal, setStatus);
      const b = buildLessonRequest({ template, inputs: effectiveInputs, pages });
      const blocking = blockingMissing("lesson", b.rendered.missing);
      if (blocking.length) throw new Error(`Complete the required fields: ${blocking.join(", ")}.`);
      resetStream(); setEditing(false); setExpandedId(null); setExpandedFollowId(null);
      const rc = ai.makeRunCtx(signal, { onText: push, onStatus: setStatus });
      const r = await runLesson({ template, inputs: effectiveInputs, pages, ctx: rc });
      // The active slider page owns this lesson. sourcePages is kept separately
      // as provenance and does not make the result visible on other pages.
      const sourcePages = ai.source.mode === "text" ? [] : pages.map((page) => page.page);
      const pageNums = ai.filePath
        ? [...new Set([...sourcePages, ai.currentPage])].sort((a, b) => a - b)
        : sourcePages;
      const label = ai.filePath ? `page ${ai.currentPage}` : "Pasted text";
      const saved = await store.createResult({
        kind: "lesson", title: `${ai.fileName || "Lesson"} · ${label}`, filePath: ai.filePath, fileName: ai.fileName || null,
        pages: pageNums, provider: r.provider, model: r.model,
        settings: { templateId: template.id, templateName: template.name, inputs: effectiveInputs },
        content: r.text, meta: snapshotMeta(r.firstUserText, { usage: r.usage, truncated: r.truncated, parts: r.parts, anchorPage: ai.currentPage, sourceMode: ai.source.mode, sourcePages }),
        groupId: pageResultGroupId("lesson", ai.filePath, ai.filePath ? [ai.currentPage] : []),
      }, ai.scopeFor("lessons"));
      return { saved, r };
    });
    resetStream();
    if (out) {
      finishGenJob(jobId, { status: "done", resultId: out.saved.id });
      setVersions((prev) => [...prev.filter((v) => v.id !== out.saved.id), out.saved]);
      activateVersion(out.saved);
      setExpandedId(out.saved.id);
      setFollowSections([]);
      setExpandedFollowId(null);
      setNote(out.r.truncated ? "The model reached its maximum response length. Use a model with a higher output limit or reduce the selected material for a complete single response." : null);
    } else {
      finishGenJob(jobId, { status: "cancelled" });
    }
  }, [ai, gatherPages, inputs, push, resetStream, run, template, activateVersion]);

  const saveEdit = async () => {
    if (!result) return;
    await store.updateResult(result.id, { content: draft });
    const updated = { ...result, content: draft };
    setBody(draft); setEditing(false); setResult(updated);
    setVersions((prev) => prev.map((v) => (v.id === result.id ? updated : v)));
  };
  const rename = async () => {
    if (result && title.trim() && title !== result.title) {
      const nextTitle = title.trim();
      await store.updateResult(result.id, { title: nextTitle });
      const updated = { ...result, title: nextTitle };
      setResult(updated);
      setVersions((prev) => prev.map((v) => (v.id === result.id ? { ...v, title: nextTitle } : v)));
    }
  };
  const append = async (text: string) => {
    if (!result) return;
    const next = `${body.trimEnd()}\n\n---\n\n${text.trim()}\n`;
    await store.updateResult(result.id, { content: next });
    const updated = { ...result, content: next };
    setBody(next); setResult(updated);
    setVersions((prev) => prev.map((v) => (v.id === result.id ? updated : v)));
  };

  const onFollowTurn = useCallback((turn: { question: string; answer: string }) => {
    const id = `fu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const section: FollowSection = {
      id,
      title: titleFromText(turn.question, "Follow-up"),
      question: turn.question,
      content: turn.answer,
      parentId: result?.id || "",
      createdAt: Date.now(),
    };
    // Keep the active lesson expanded so the follow-up composer stays available.
    // Expand the newest follow-up card for reading.
    setFollowSections((prev) => [...prev, section]);
    setExpandedFollowId(id);
  }, [result?.id]);

  const [editingFollowId, setEditingFollowId] = useState<string | null>(null);
  const [followDraft, setFollowDraft] = useState("");
  const [regenFollowId, setRegenFollowId] = useState<string | null>(null);

  const deleteFollow = (id: string) => {
    setFollowSections((prev) => prev.filter((s) => s.id !== id));
    if (expandedFollowId === id) setExpandedFollowId(null);
    if (editingFollowId === id) setEditingFollowId(null);
  };

  const saveFollowEdit = (id: string) => {
    setFollowSections((prev) => prev.map((s) => (s.id === id ? { ...s, content: followDraft } : s)));
    setEditingFollowId(null);
  };

  const copyFollow = async (content: string) => {
    try { await navigator.clipboard.writeText(content); } catch { /* ignore */ }
  };

  const regenerateFollow = async (section: FollowSection) => {
    if (!result || !section.question.trim()) return;
    setRegenFollowId(section.id);
    setExpandedFollowId(section.id);
    try {
      const conv = await store.getOrCreateConversation(result.id, result.filePath);
      const out = await run(async (signal, setStatus) => {
        const rc = ai.makeRunCtx(signal, { onStatus: setStatus });
        const sourceImages = await loadResultPageImages(result, rc);
        return askFollowUp({
          conversation: conv,
          result,
          baseAssistantText: result.content ?? body,
          question: section.question,
          sourceImages,
          ctx: rc,
        });
      });
      if (out?.answer) {
        setFollowSections((prev) => prev.map((s) => (
          s.id === section.id ? { ...s, content: out.answer, createdAt: Date.now() } : s
        )));
      }
    } finally {
      setRegenFollowId(null);
    }
  };
  const saveNow = async () => { if (!result) return; await store.promoteToSaved(result.id); setResult({ ...result }); setNote("Saved permanently."); };
  const isTemp = !!result && store.scopeOf(result.id) === "temp";
  const remove = async () => {
    if (!result) return;
    const id = result.id;
    await store.deleteResult(id);
    setConfirmDelete(false);
    setVersions((prev) => {
      const next = prev.filter((v) => v.id !== id);
      if (next.length) activateVersion(next[next.length - 1]);
      else activateVersion(null);
      return next;
    });
    setFollowSections((prev) => prev.filter((s) => s.parentId !== id));
    setNote("Lesson deleted.");
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      setNote("Copy failed.");
    }
  };
  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);
  const noProvider = candidateChain(ai.settings, ai.providers).length === 0;
  const text = busy ? stream : body;
  const meta = result?.meta ?? {};
  const baseText = useMemo(() => body, [body]);

  return (
    <div className={active ? "space-y-3 p-3" : "hidden"}>
      <SourcePicker />
      <div className="space-y-2.5 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
        <TemplatePicker
          kind="lesson"
          value={template.id}
          onChange={setTplId}
          trailing={
            <Btn variant="soft" className="shrink-0 self-center" onClick={() => setCustomPromptOpen(true)}>
              <Plus size={13} />Custom prompt
            </Btn>
          }
        />
        {(asksForStudentName || asksForLanguage || asksForTeachingStyle) && (
          <div className="grid grid-cols-2 gap-2">
            {asksForStudentName && (
              <Field label="Student name">
                <div className="relative"><UserRound size={13} className="pointer-events-none absolute start-2.5 top-2.5 text-[var(--mg-muted)]" /><Input className="ps-7" value={inputs.studentName ?? ""} onChange={(e) => set({ studentName: e.target.value })} placeholder="Enter the learner's name" /></div>
              </Field>
            )}
            {asksForLanguage && (
              <Field label="Output language" hint="Set in AI settings → Generation defaults">
                <div className="flex items-center gap-2 rounded-lg border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-2.5 py-1.5 text-[13px] text-[var(--mg-text)]">
                  <Languages size={13} className="shrink-0 text-[var(--mg-muted)]" />
                  <span className="min-w-0 truncate">{inputs.language?.trim() || "Persian"}</span>
                </div>
              </Field>
            )}
            {asksForTeachingStyle && (
              <Field label="Teaching style">
                <Select value={inputs.teachingStyle ?? ""} onChange={(e) => set({ teachingStyle: e.target.value || undefined })}>
                  <option value="">Template default</option>
                  {TEACHING_STYLES.map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
                </Select>
              </Field>
            )}
          </div>
        )}
        {template.id === PRIVATE_MENTOR_TEMPLATE_ID && (
          <Field label="Response volume" hint="Medium matches the product teaching standard">
            <div className="grid grid-cols-3 gap-1.5">
              {([
                { id: "short", label: "Short", hint: "Dense notes" },
                { id: "medium", label: "Medium", hint: "Default" },
                { id: "long", label: "Long", hint: "Richer detail" },
              ] as const).map((opt) => {
                const on = (inputs.responseLength ?? "medium") === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => set({ responseLength: opt.id })}
                    className={`rounded-xl border px-2 py-2 text-center transition ${on ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.14)] text-[var(--mg-accent)] shadow-[0_0_0_1px_rgb(var(--nm-accent)/0.2)]" : "border-[var(--mg-border)] bg-[var(--mg-surface-2)] text-[var(--mg-muted)] hover:border-[var(--mg-accent)]/40 hover:text-[var(--mg-text)]"}`}
                  >
                    <div className="text-[12px] font-semibold">{opt.label}</div>
                    <div className="text-[9.5px] opacity-80">{opt.hint}</div>
                  </button>
                );
              })}
            </div>
          </Field>
        )}
        <div className="flex gap-2">
          {busy ? <Btn variant="soft" className="flex-1" onClick={cancel}><Square size={13} />Stop</Btn> : <Btn variant="primary" className="h-12 flex-1 text-[14px]" onClick={() => void generate()} disabled={noProvider}><Wand2 size={16} />{result ? "Generate new version" : "Teach me this"}</Btn>}
          <Btn
            variant="soft"
            onClick={() => window.dispatchEvent(new CustomEvent("margyn-ai-bridge-action", { detail: "export-lesson" }))}
            title="Create the Lesson ZIP and copy it to the clipboard (same as Ctrl+L)"
            aria-label="Export and copy Lesson ZIP"
          ><ClipboardCopy size={14} />Export &amp; Copy</Btn>
        </div>
        {noProvider && <div className="text-[12px] text-amber-400">Connect Custom → BazaarLink and select a verified free model in Providers.</div>}
        {busy && <div className="flex items-center gap-2 text-[12px] text-[var(--mg-muted)]"><MargynMark state="preparing" size={26} />{status}</div>}
      </div>

      {error && <ErrorBanner error={error} onDismiss={() => setError(null)} handlers={{ retry: () => void generate(), openProviders: () => ai.goTab("providers"), diagnose: () => ai.goTab("providers"), switchProvider: () => ai.goTab("providers"), changeModel: () => ai.goTab("providers"), reducePages: () => ai.setSource({ mode: "range" }), useText: () => void ai.updateSettings({ sendPageImages: false }) }} />}
      {note && !busy && <div className="text-[12px] text-[var(--mg-muted)]">{note}</div>}

      {!text && !busy && !result && versions.length === 0 && <Empty icon={<BookOpen size={28} />} title="Your lesson will appear here">Pick pages, choose a style, and press “Teach me this”. Lessons stay available this session; press Save to keep one permanently (or change this in the Data settings).</Empty>}
      {(text || result || busy || versions.length > 0) && (
        <div className="space-y-2.5">
          <div className="mb-1 flex items-center gap-2 px-0.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[rgb(var(--nm-accent)/.13)] text-[var(--mg-accent)]"><Sparkles size={15} /></span>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-semibold tracking-wide text-[var(--mg-text)]">AI STUDY NOTES</div>
              <div className="text-[10.5px] text-[var(--mg-muted)]">
                {versions.length > 1 ? `${versions.length} versions on this page · click a header to expand` : "Structured explanation · source-grounded output"}
              </div>
            </div>
            <Chip tone={busy ? "accent" : "ok"}>{busy ? "Generating" : "Ready"}</Chip>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)]/80 px-2.5 py-2">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-[var(--mg-text)]">Text direction</div>
              <div className="text-[10px] text-[var(--mg-muted)]">Applies to every lesson &amp; follow-up on this page · display only</div>
            </div>
            <div className="inline-flex rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] p-0.5" role="group" aria-label="Notes text direction">
              <button
                type="button"
                onClick={() => setNotesDirPersist("ltr")}
                className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${notesDir === "ltr" ? "bg-[var(--mg-accent)] text-white shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]"}`}
                aria-pressed={notesDir === "ltr"}
              >
                LTR
              </button>
              <button
                type="button"
                onClick={() => setNotesDirPersist("auto")}
                className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${notesDir === "auto" ? "bg-[var(--mg-accent)] text-white shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]"}`}
                aria-pressed={notesDir === "auto"}
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() => setNotesDirPersist("rtl")}
                className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${notesDir === "rtl" ? "bg-[var(--mg-accent)] text-white shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]"}`}
                aria-pressed={notesDir === "rtl"}
              >
                RTL
              </button>
            </div>
          </div>

          <LessonDirContext.Provider value={notesForceDir}>
          {versions.map((v, index) => {
            const isOpen = expandedId === v.id;
            const isActive = result?.id === v.id;
            const content = isActive ? (editing ? draft : body) : (v.content ?? "");
            return (
              <article
                key={v.id}
                className="overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[linear-gradient(145deg,var(--mg-surface),var(--mg-bg))] shadow-[0_10px_28px_rgba(0,0,0,.10)]"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (isOpen) {
                      setExpandedId(null);
                    } else {
                      activateVersion(v);
                      setExpandedFollowId(null);
                    }
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-start hover:bg-[var(--mg-surface-2)]/60"
                  aria-expanded={isOpen}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[rgb(var(--nm-accent)/0.12)] text-[10px] font-bold tabular-nums text-[var(--mg-accent)]">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-semibold text-[var(--mg-text)]">{v.title || `Lesson ${index + 1}`}</span>
                    <span className="block text-[10px] text-[var(--mg-muted)]">
                      {new Date(v.createdAt).toLocaleString()} · {v.model || v.provider || "model"}
                    </span>
                  </span>
                  <ChevronDown size={16} className={`shrink-0 text-[var(--mg-muted)] transition-transform ${isOpen ? "rotate-180" : ""}`} />
                </button>

                {isOpen && (
                  <div className="border-t border-[var(--mg-border)] px-3 pb-3 pt-2 sm:px-4">
                    {result && result.id === v.id && !busy && (
                      <div className="mb-2">
                        <Input
                          className="min-w-[140px] w-full !py-1 font-semibold"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          onBlur={() => void rename()}
                          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
                          aria-label="Lesson title"
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>
                    )}
                    {editing && result?.id === v.id ? (
                      <div className="space-y-2">
                        <TextArea rows={16} value={draft} onChange={(e) => setDraft(e.target.value)} className="font-serif text-[14px] leading-[1.85]" />
                        <div className="flex gap-1.5">
                          <Btn size="sm" variant="primary" onClick={() => void saveEdit()}>Save edits</Btn>
                          <Btn size="sm" onClick={() => setEditing(false)}>Cancel</Btn>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl bg-[var(--mg-bg)] px-3 py-3.5 sm:px-4 sm:py-4" style={{ userSelect: "text", WebkitUserSelect: "text" }}>
                        <Reveal text={content} live={busy && result?.id === v.id} forceDir={notesForceDir} className="select-text text-[14px] leading-[1.85]" />
                      </div>
                    )}
                    {result?.id === v.id && !busy && !editing && (
                      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--mg-border)] pt-2.5">
                        <Btn size="sm" onClick={() => { setDraft(body); setEditing(true); }}><Pencil size={12} />Edit</Btn>
                        <Btn size="sm" onClick={() => void generate()}><RefreshCw size={12} />Regenerate</Btn>
                        <Btn size="sm" onClick={() => download(`${title || "lesson"}.md`, body)}><Download size={12} />Export .md</Btn>
                        <Btn size="sm" variant="danger" onClick={() => setConfirmDelete(true)}><Trash2 size={12} />Delete</Btn>
                        {isTemp && ai.canSave("lessons") && (
                          <Btn size="sm" variant="primary" onClick={() => void saveNow()}><Save size={12} />Save lesson</Btn>
                        )}
                        <Btn size="sm" onClick={() => void copy()} title="Copy the entire generated lesson" className={copied ? "text-[var(--mg-accent)]" : undefined}>
                          {copied ? (<><Check size={12} className="text-[var(--mg-accent)]" /><span className="text-[var(--mg-accent)]">Copied!</span></>) : (<><Copy size={12} />Copy entire text</>)}
                        </Btn>
                      </div>
                    )}

                    {/* Follow-ups belonging to this lesson version — stay attached under the parent */}
                    <div className="mt-3 space-y-2">
                      {followSections.filter((s) => s.parentId === v.id).map((s) => {
                        const open = expandedFollowId === s.id;
                        const isEditing = editingFollowId === s.id;
                        const isRegen = regenFollowId === s.id;
                        const questionText = (s.question || s.title || "").trim();
                        return (
                          <article key={s.id} className="overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] shadow-[0_8px_22px_rgba(0,0,0,.08)]">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (open) setExpandedFollowId(null);
                                else setExpandedFollowId(s.id);
                              }}
                              className="flex w-full items-center gap-2 px-3 py-2.5 text-start hover:bg-[var(--mg-surface-2)]/60"
                              aria-expanded={open}
                            >
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[rgb(var(--nm-accent)/0.10)] text-[var(--mg-accent)]">
                                <Sparkles size={13} />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12.5px] font-semibold text-[var(--mg-text)]" dir={notesForceDir ?? "auto"}>{questionText || "Follow-up"}</span>
                                <span className="block text-[10px] text-[var(--mg-muted)]">Follow-up · {new Date(s.createdAt).toLocaleString()}</span>
                              </span>
                              <ChevronDown size={16} className={`shrink-0 text-[var(--mg-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
                            </button>
                            {open && (
                              <div className="space-y-3 border-t border-[var(--mg-border)] px-3 py-3 sm:px-4">
                                {/* Full user question — not title-only */}
                                <div className="rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-bg)]/80 p-3 sm:p-3.5">
                                  <div className="mb-2 flex items-center gap-2">
                                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--mg-surface-2)] text-[var(--mg-muted)]">
                                      <UserRound size={12} />
                                    </span>
                                    <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--mg-muted)]">You asked</span>
                                  </div>
                                  <div
                                    dir={notesForceDir ?? "auto"}
                                    className="select-text whitespace-pre-wrap text-[13.5px] leading-[1.75] text-[var(--mg-text)]"
                                    style={{ userSelect: "text", WebkitUserSelect: "text" }}
                                  >
                                    {questionText || "—"}
                                  </div>
                                </div>

                                {/* Assistant answer */}
                                {isEditing ? (
                                  <div className="space-y-2">
                                    <div className="mb-1 flex items-center gap-2 px-0.5">
                                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[rgb(var(--nm-accent)/0.12)] text-[var(--mg-accent)]">
                                        <Sparkles size={12} />
                                      </span>
                                      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--mg-muted)]">Answer</span>
                                    </div>
                                    <TextArea rows={10} value={followDraft} onChange={(e) => setFollowDraft(e.target.value)} className="text-[14px] leading-[1.85]" />
                                    <div className="flex gap-1.5">
                                      <Btn size="sm" variant="primary" onClick={() => saveFollowEdit(s.id)}>Save edits</Btn>
                                      <Btn size="sm" onClick={() => setEditingFollowId(null)}>Cancel</Btn>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="rounded-2xl border border-[var(--mg-border)] bg-[linear-gradient(145deg,var(--mg-surface),var(--mg-bg))] p-3 sm:p-3.5">
                                    <div className="mb-2 flex items-center gap-2">
                                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[rgb(var(--nm-accent)/0.12)] text-[var(--mg-accent)]">
                                        <Sparkles size={12} />
                                      </span>
                                      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--mg-muted)]">Answer</span>
                                    </div>
                                    <div className="rounded-xl bg-[var(--mg-bg)]/70 px-3 py-3 sm:px-3.5 sm:py-3.5" style={{ userSelect: "text", WebkitUserSelect: "text" }}>
                                      {isRegen ? (
                                        <span className="flex items-center gap-2 text-[var(--mg-muted)]"><MargynMark state="receiving" />Regenerating…</span>
                                      ) : (
                                        <Reveal text={s.content} forceDir={notesForceDir} className="select-text text-[14px] leading-[1.85]" />
                                      )}
                                    </div>
                                  </div>
                                )}

                                {!isEditing && !isRegen && (
                                  <div className="flex flex-wrap gap-1.5 border-t border-[var(--mg-border)] pt-2.5">
                                    <Btn size="sm" onClick={() => { setFollowDraft(s.content); setEditingFollowId(s.id); }}><Pencil size={12} />Edit</Btn>
                                    <Btn size="sm" onClick={() => void regenerateFollow(s)}><RefreshCw size={12} />Regenerate</Btn>
                                    <Btn size="sm" onClick={() => download(`${s.title || "follow-up"}.md`, `## Question\n\n${questionText}\n\n## Answer\n\n${s.content}`)}><Download size={12} />Export .md</Btn>
                                    <Btn size="sm" variant="danger" onClick={() => deleteFollow(s.id)}><Trash2 size={12} />Delete</Btn>
                                    <Btn size="sm" onClick={() => void copyFollow(`Question:\n${questionText}\n\nAnswer:\n${s.content}`)}><Copy size={12} />Copy entire text</Btn>
                                  </div>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}

                      {result?.id === v.id && !busy && !editing && (
                        <FollowUpChat
                          result={result}
                          baseAssistantText={body || result.content || ""}
                          quick={[...QUICK]}
                          placeholder="Ask about this lesson…"
                          onBusy={setChatBusy}
                          onTurnComplete={onFollowTurn}
                        />
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}

          {/* Streaming brand-new generation before it is saved into versions */}
          {busy && !versions.some((v) => v.id === result?.id) && (
            <article className="overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3 sm:p-4">
              <div className="mb-2 flex items-center gap-2 text-[12px] text-[var(--mg-muted)]">
                <MargynMark state="receiving" />Writing new version…
              </div>
              {text && (
                <div className="rounded-xl bg-[var(--mg-bg)] px-3 py-3.5">
                  <Reveal text={text} live forceDir={notesForceDir} className="select-text text-[14px] leading-[1.85]" />
                </div>
              )}
            </article>
          )}

          {chatBusy && null}
          </LessonDirContext.Provider>
        </div>
      )}

      {customPromptOpen && (
        <Modal wide title="Create a custom Lesson prompt" onClose={() => !savingCustomPrompt && setCustomPromptOpen(false)}
          footer={<><Btn onClick={() => setCustomPromptOpen(false)} disabled={savingCustomPrompt}>Cancel</Btn><Btn variant="primary" onClick={() => void saveCustomPrompt()} disabled={savingCustomPrompt || !customPromptName.trim() || !customPromptBody.trim()}>{savingCustomPrompt ? "Saving…" : "Save prompt"}</Btn></>}>
          <div className="space-y-3">
            <Field label="Prompt name"><Input autoFocus value={customPromptName} onChange={(e) => setCustomPromptName(e.target.value)} placeholder="Give your prompt a name" /></Field>
            <Field label="Prompt instructions" hint="Use {{language}} for the output-language field, {{student_name}} for the student-name field, and {{page_content}} to include the selected source.">
              <TextArea ref={customPromptBodyRef} rows={14} value={customPromptBody} onChange={(e) => setCustomPromptBody(e.target.value)} className="font-mono text-[12.5px]" placeholder="Write your custom Lesson prompt here…" />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_VARS.filter((v) => ["page_content", "student_name", "language"].includes(v.name)).map((v) => (
                <button key={v.name} type="button" title={v.hint} onClick={() => insertCustomVariable(v.name)} className="rounded-md bg-[var(--mg-surface-2)] px-2 py-1 font-mono text-[11px] text-[var(--mg-muted)] hover:text-[var(--mg-text)]">{`{{${v.name}}}`}</button>
              ))}
            </div>
            <p className="text-[11px] text-[var(--mg-muted)]">Saved prompts appear in the Lesson prompt list and remain available according to your AI data-storage settings.</p>
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title="Delete this lesson?"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <Btn size="sm" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Btn>
              <Btn
                size="sm"
                variant="danger"
                disabled={busy || !result}
                onClick={() => void remove()}
              >
                <Trash2 size={12} />Confirm delete
              </Btn>
            </>
          }
        >
          <p className="text-[12px] leading-relaxed text-[var(--mg-muted)]">
            Are you sure you want to permanently delete this lesson? Its saved content and
            associated lesson conversation will be removed. This action cannot be undone.
          </p>
        </Modal>
      )}
    </div>
  );
}
