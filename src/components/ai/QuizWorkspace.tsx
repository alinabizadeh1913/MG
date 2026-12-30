"use client";
import { MargynMark, Reveal } from "./reveal";
import { LessonDirContext } from "./Markdown";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ClipboardList, Copy, Download, ClipboardCopy, History, Minus, Pencil, Plus, RefreshCw, Sparkles, Square, Trash2, UserRound, Wand2 } from "lucide-react";
import { blockingMissing, builtinsFor, TEMPLATE_VARS } from "@/ai/templates";
import { buildQuizRequest, pageRangeLabel, planQuiz, validateQuizConfig, type LessonInputs } from "@/ai/promptBuilder";
import { askFollowUp, loadResultPageImages, loadSource, quizContextText, runQuiz, snapshotMeta } from "@/ai/services";
import { candidateChain } from "@/ai/client";
import type { Difficulty, QuizConfig, QuizQuestion, SourcePage } from "@/ai/types";
import { pageResultGroupId } from "@/ai/pageGroups";
import { DIFFICULTIES } from "@/ai/types";
import * as store from "@/db/ai";
import { useAi } from "./aiContext";
import { SourcePicker } from "./SourcePicker";
import { TemplatePicker } from "./TemplateManager";
import { QuizRunner } from "./QuizRunner";
import { ErrorBanner } from "./ErrorBanner";
import { FollowUpChat } from "./FollowUpChat";
import { download, useRunner } from "./hooks";
import { beginGenJob, finishGenJob } from "@/ai/generationJobs";
import { Btn, Chip, Empty, Field, Input, Modal, Select, Spinner, TextArea, Toggle, cx } from "./ui";

const DL: Record<Difficulty, string> = { easy: "Easy", normal: "Medium", hard: "Hard", very_hard: "Very hard / Extreme", expert: "Olympiad / Genius / Research" };
const QUESTION_COUNT_PRESETS = [2, 4, 6, 8, 10, 12] as const;


/** If a stored follow-up is raw quiz JSON, show a readable Markdown version instead. */
function formatStoredFollowUp(text: string): string {
  const t = (text || "").trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return text;
  if (!/"slot"\s*:|"correctIndex"\s*:|"choices"\s*:/.test(t)) return text;
  try {
    const raw = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const obj = JSON.parse(raw);
    const item = Array.isArray(obj) ? obj[0] : obj;
    if (!item || typeof item !== "object") return text;
    const lines: string[] = [];
    const q = item.question || item.prompt;
    if (q) lines.push(`## ${String(q).trim()}`, "");
    if (Array.isArray(item.choices)) {
      item.choices.forEach((c: string, i: number) => {
        const mark = item.correctIndex === i ? " ✓" : "";
        lines.push(`- **${String.fromCharCode(65 + i)}.** ${c}${mark}`);
      });
      lines.push("");
    }
    if (item.explanation) lines.push(String(item.explanation).trim(), "");
    if (Array.isArray(item.sourcePages) && item.sourcePages.length) {
      lines.push(`*Source: p. ${item.sourcePages.join(", ")}*`);
    }
    const out = lines.join("\n").trim();
    return out.length > 20 ? out : text;
  } catch {
    return text;
  }
}

type FollowSection = { id: string; title: string; question: string; content: string; parentId: string; createdAt: number };

function titleFromText(text: string, fallback: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return fallback;
  return line.length > 72 ? `${line.slice(0, 72)}…` : line;
}

/** Resize a difficulty mix without losing its proportions. Uses largest-remainder
 * allocation so the resulting counts always add up to the requested total. */
function resizeDifficultyMix(total: number, current: Record<Difficulty, number>): Record<Difficulty, number> {
  const target = Math.max(1, Math.min(40, Math.round(total)));
  const fallback: Record<Difficulty, number> = { easy: 0, normal: 0, hard: 0, very_hard: 7, expert: 3 };
  const source = DIFFICULTIES.reduce((acc, difficulty) => {
    acc[difficulty] = Math.max(0, Number.isFinite(current[difficulty]) ? current[difficulty] : 0);
    return acc;
  }, {} as Record<Difficulty, number>);
  const weightTotal = DIFFICULTIES.reduce((sum, difficulty) => sum + source[difficulty], 0);
  const weights = weightTotal > 0 ? source : fallback;
  const sum = weightTotal > 0 ? weightTotal : DIFFICULTIES.reduce((n, d) => n + fallback[d], 0);
  const result = {} as Record<Difficulty, number>;
  const remainders: Array<{ difficulty: Difficulty; fraction: number }> = [];
  let assigned = 0;
  for (const difficulty of DIFFICULTIES) {
    const exact = target * weights[difficulty] / sum;
    result[difficulty] = Math.floor(exact);
    assigned += result[difficulty];
    remainders.push({ difficulty, fraction: exact - result[difficulty] });
  }
  remainders.sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < target - assigned; i++) result[remainders[i].difficulty] += 1;
  return result;
}
const QUICK = [{ key: "simpler", label: "Explain more simply" }, { key: "deeper", label: "Go deeper" }, { key: "example", label: "Another example" }] as const;

type View = { mode: "config" } | { mode: "run"; result: store.AiResultRow; questions: QuizQuestion[]; subset?: string; revealFrom?: number };

export function QuizWorkspace({ active }: { active: boolean }) {
  const ai = useAi();
  const quizTemplates = ai.templates.quiz;
  const [templateId, setTemplateId] = useState("");
  const appliedQuizTemplate = useRef(ai.settings.defaultTemplate.quiz);
  const template = quizTemplates.find((item) => item.id === templateId) ?? builtinsFor("quiz")[0];
  const [customPromptOpen, setCustomPromptOpen] = useState(false);
  const [customPromptName, setCustomPromptName] = useState("");
  const [customPromptBody, setCustomPromptBody] = useState("");
  const [savingCustomPrompt, setSavingCustomPrompt] = useState(false);
  const customPromptBodyRef = useRef<HTMLTextAreaElement>(null);
  const [cfg, setCfg] = useState<QuizConfig>(() => ({
    total: ai.settings.quizDefaults.questionCount,
    distribution: { ...ai.settings.quizDefaults.difficultyDistribution },
    types: ["multiple_choice"], analyticalFormat: "mcq", choicesCount: 4, allowMultiple: false,
    includeExplanations: ai.settings.quizDefaults.includeExplanations,
    showAnswers: ai.settings.quizDefaults.showAnswers,
    language: ai.settings.quizDefaults.language || ai.settings.language || "Persian",
    examStyle: ai.settings.quizDefaults.examStyle, focus: "",
  }));
  useEffect(() => {
    if (!active || !template) return;
    window.dispatchEvent(new CustomEvent("margyn-ai-bridge-context", { detail: {
      kind: "quiz", context: {
        promptId: template.id, promptBody: template.body, promptName: template.name,
        settings: { ...cfg, includeExplanations: cfg.includeExplanations },
      },
    } }));
  }, [active, template?.id, template?.body, template?.name, cfg]);
  const appliedQuizDefaults = useRef(ai.settings.quizDefaults);
  const inputs = useMemo<LessonInputs>(() => ({}), []);
  const [view, setView] = useState<View>({ mode: "config" });
  const [saveEnabled, setSaveEnabled] = useState(() => ai.canSave("quizzes") || ai.canSave("quizResults"));
  const [showDisableSave, setShowDisableSave] = useState(false);
  const [disableSavePhrase, setDisableSavePhrase] = useState("");
  const [report, setReport] = useState<{ rejected: number; warnings: string[] } | null>(null);
  const [sets, setSets] = useState<store.ResultSummary[]>([]);
  const { run, cancel, busy, status, error, setError } = useRunner();
  const [followSections, setFollowSections] = useState<FollowSection[]>([]);
  const [expandedFollowId, setExpandedFollowId] = useState<string | null>(null);
  const [editingFollowId, setEditingFollowId] = useState<string | null>(null);
  const [followDraft, setFollowDraft] = useState("");
  const [regenFollowId, setRegenFollowId] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  type TextDir = "rtl" | "ltr" | "auto";
  const quizDirKey = `mg.quiz.textDir:${ai.filePath || ""}:${ai.currentPage || 0}`;
  const readTextDir = (raw: string | null): TextDir =>
    raw === "ltr" || raw === "rtl" || raw === "auto" ? raw : "auto";
  const [textDir, setTextDir] = useState<TextDir>(() => {
    try { return readTextDir(localStorage.getItem(quizDirKey)); } catch { return "auto"; }
  });
  useEffect(() => {
    try { setTextDir(readTextDir(localStorage.getItem(quizDirKey))); } catch { /* ignore */ }
  }, [quizDirKey]);
  const setTextDirPersist = (d: TextDir) => {
    setTextDir(d);
    try { localStorage.setItem(quizDirKey, d); } catch { /* ignore */ }
  };
  const quizForceDir: "rtl" | "ltr" | null = textDir === "auto" ? null : textDir;
  const quizDirAttr: "rtl" | "ltr" | "auto" = textDir === "auto" ? "auto" : textDir;


  useEffect(() => {
    const savedDefault = ai.settings.defaultTemplate.quiz;
    const changedDefault = appliedQuizTemplate.current !== savedDefault;
    if (changedDefault) {
      appliedQuizTemplate.current = savedDefault;
      if (savedDefault && quizTemplates.some((item) => item.id === savedDefault)) { setTemplateId(savedDefault); return; }
    }
    if (templateId && quizTemplates.some((item) => item.id === templateId)) return;
    const defaultBuiltin = builtinsFor("quiz")[0]?.id;
    const preferred = savedDefault && quizTemplates.some((item) => item.id === savedDefault)
      ? savedDefault
      : (defaultBuiltin && quizTemplates.some((item) => item.id === defaultBuiltin) ? defaultBuiltin : quizTemplates[0]?.id ?? defaultBuiltin ?? "");
    setTemplateId(preferred);
  }, [quizTemplates, templateId, ai.settings.defaultTemplate.quiz]);

  useEffect(() => {
    const defaults = ai.settings.quizDefaults;
    if (appliedQuizDefaults.current === defaults) return;
    appliedQuizDefaults.current = defaults;
    setCfg((current) => ({
      ...current,
      total: defaults.questionCount,
      distribution: { ...defaults.difficultyDistribution },
      language: defaults.language || ai.settings.language || "Persian",
      examStyle: defaults.examStyle,
      showAnswers: defaults.showAnswers,
      includeExplanations: defaults.includeExplanations,
    }));
  }, [ai.settings.quizDefaults, ai.settings.language]);


  useEffect(() => {
    setSaveEnabled(ai.canSave("quizzes") || ai.canSave("quizResults"));
  }, [ai.settings.persistence.defaultMode, ai.settings.persistence.overrides.quizzes, ai.settings.persistence.overrides.quizResults]);

  const total = useMemo(() => DIFFICULTIES.reduce((a, d) => a + (cfg.distribution[d] || 0), 0), [cfg.distribution]);
  const fullCfg = useMemo<QuizConfig>(() => ({ ...cfg, total }), [cfg, total]);
  const check = useMemo(() => validateQuizConfig(fullCfg, ai.resolvePages().pages.length || 1), [fullCfg, ai]);
  const noProvider = candidateChain(ai.settings, ai.providers).length === 0;

  const insertCustomVariable = (name: string) => {
    const element = customPromptBodyRef.current;
    const token = `{{${name}}}`;
    const start = element?.selectionStart ?? customPromptBody.length;
    const end = element?.selectionEnd ?? customPromptBody.length;
    const next = customPromptBody.slice(0, start) + token + customPromptBody.slice(end);
    setCustomPromptBody(next);
    requestAnimationFrame(() => {
      element?.focus();
      const position = start + token.length;
      element?.setSelectionRange(position, position);
    });
  };

  const saveCustomPrompt = async () => {
    if (!customPromptName.trim() || !customPromptBody.trim() || savingCustomPrompt) return;
    setSavingCustomPrompt(true);
    try {
      const saved = await store.saveTemplate({
        id: "", kind: "quiz", name: customPromptName.trim(),
        description: "Custom quiz prompt", category: "Custom", body: customPromptBody.trim(),
      }, ai.scopeFor("templates"));
      await ai.reloadTemplates();
      setTemplateId(saved.id);
      setCustomPromptOpen(false);
      setCustomPromptName("");
      setCustomPromptBody("");
      ai.notify("Custom quiz prompt saved.", "ok");
    } catch {
      ai.notify("Could not save the custom quiz prompt.", "bad");
    } finally {
      setSavingCustomPrompt(false);
    }
  };

  const refreshSets = useCallback(async () => { setSets(ai.filePath ? await store.listResults({ filePath: ai.filePath, pageNumber: ai.currentPage, kind: "quiz", limit: 12 }) : []); }, [ai.filePath, ai.currentPage]);
  useEffect(() => { if (active && view.mode === "config") void refreshSets(); }, [active, view.mode, refreshSets]);

  const loadFollowSections = useCallback(async (resultId: string, filePath: string | null) => {
    try {
      const c = await store.getOrCreateConversation(resultId, filePath);
      const msgs = await store.getRecentMessages(c.id, 200);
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
          content: formatStoredFollowUp(answer),
          parentId: resultId,
          createdAt,
        });
      }
      return sections;
    } catch {
      return [] as FollowSection[];
    }
  }, []);

  const open = useCallback(async (id: string) => {
    const r = await store.getResult(id);
    if (!r) return;
    const qs = await store.getQuestions(id);
    setEditingFollowId(null);
    setRegenFollowId(null);
    setView({ mode: "run", result: r, questions: qs });
    const sections = await loadFollowSections(r.id, r.filePath);
    setFollowSections(sections);
    setExpandedFollowId(sections.length ? sections[sections.length - 1].id : null);
  }, [loadFollowSections]);

  useEffect(() => {
    const po = ai.pendingOpen;
    if (!po || po.kind !== "quiz") return;
    open(po.id).finally(() => ai.clearPendingOpen());
  }, [ai.pendingOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload persisted follow-up conversation whenever the active quiz result changes.
  const runResultId = view.mode === "run" ? view.result.id : null;
  const runFilePath = view.mode === "run" ? view.result.filePath : null;
  useEffect(() => {
    if (!runResultId) {
      setFollowSections([]);
      setExpandedFollowId(null);
      setEditingFollowId(null);
      setRegenFollowId(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const sections = await loadFollowSections(runResultId, runFilePath);
      if (cancelled) return;
      setFollowSections(sections);
      setExpandedFollowId(sections.length ? sections[sections.length - 1].id : null);
    })();
    return () => { cancelled = true; };
  }, [runResultId, runFilePath, loadFollowSections]);

  const onFollowTurn = useCallback((turn: { question: string; answer: string }) => {
    const id = `fu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const parentId = view.mode === "run" ? view.result.id : "";
    const section: FollowSection = {
      id,
      title: titleFromText(turn.question, "Follow-up"),
      question: turn.question,
      content: formatStoredFollowUp(turn.answer),
      parentId,
      createdAt: Date.now(),
    };
    setFollowSections((prev) => [...prev, section]);
    setExpandedFollowId(id);
  }, [view]);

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
    if (view.mode !== "run" || !section.question.trim()) return;
    const result = view.result;
    const questions = view.questions;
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
          baseAssistantText: quizContextText(questions),
          question: section.question,
          sourceImages,
          ctx: rc,
        });
      });
      if (out?.answer) {
        setFollowSections((prev) => prev.map((s) => (
          s.id === section.id ? { ...s, content: formatStoredFollowUp(out.answer), createdAt: Date.now() } : s
        )));
      }
    } finally {
      setRegenFollowId(null);
    }
  };

  // Per-page isolation only — never auto-enter run mode.
  // The slide locks exclusively when the learner explicitly opens a quiz
  // (Saved → Open, or "Quiz sets for this page" → open) or generates one.
  // Merely landing on a page that has quiz sets must leave config mode.
  const quizPageScopeKey = `${ai.filePath ?? ""}::${ai.currentPage}`;
  const quizPageScopeRef = useRef(quizPageScopeKey);
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const scopeChanged = quizPageScopeRef.current !== quizPageScopeKey;
    quizPageScopeRef.current = quizPageScopeKey;
    if (ai.pendingOpen?.kind === "quiz") return;
    if (busy) return;

    const current = viewRef.current;
    if (current.mode === "run") {
      const anchor = Number(current.result.anchorPage ?? current.result.meta?.anchorPage);
      const samePage =
        current.result.filePath === ai.filePath &&
        Number.isSafeInteger(anchor) &&
        anchor === ai.currentPage;
      // Leaving the quiz's page (or file) exits the runner and unlocks the slide.
      if (!samePage) setView({ mode: "config" });
    } else if (scopeChanged) {
      setView({ mode: "config" });
    }
    void refreshSets();
  }, [quizPageScopeKey, ai.filePath, ai.currentPage, ai.pendingOpen, busy, active, refreshSets]);

  const gather = useCallback(async (signal: AbortSignal, setStatus: (s: string) => void): Promise<SourcePage[]> => {
    if (ai.source.mode === "text") {
      if (!ai.source.text.trim()) throw new Error("Paste some text first.");
      return [{ page: 1, text: ai.source.text.trim() }];
    }
    const r = ai.resolvePages();
    if (r.error || !r.pages.length) throw new Error(r.error || "Select at least one page.");
    if (!ai.filePath) throw new Error("Open a PDF first.");
    const lease = await ai.acquireDoc();
    try {
      return (await loadSource(lease.doc, ai.filePath, r.pages, ai.makeRunCtx(signal, { onStatus: setStatus }))).pages;
    } finally {
      lease.release();
    }
  }, [ai]);

  const generate = useCallback(async (append?: { result: store.AiResultRow; existing: QuizQuestion[]; count: number }) => {
    const useCfg: QuizConfig = append ? { ...fullCfg, total: append.count, types: ["multiple_choice"], choicesCount: 4, allowMultiple: false, distribution: { easy: 0, normal: 0, hard: 0, very_hard: Math.ceil(append.count / 2), expert: Math.floor(append.count / 2) } as Record<Difficulty, number> } : { ...fullCfg, types: ["multiple_choice"], choicesCount: 4, allowMultiple: false };
    const jobId = beginGenJob({
      kind: "quiz",
      label: `Quiz · ${ai.fileName || "text"} · p.${ai.currentPage || "—"}`,
      filePath: ai.filePath,
      page: ai.currentPage,
    });
    const out = await run(async (signal, setStatus) => {
      const pages = append ? await (async () => {
        const meta = append.result.meta ?? {};
        const stored = Array.isArray(meta.sourcePages) ? meta.sourcePages as number[] : append.result.pages;
        if (meta.sourceMode === "text" || !stored.length || !ai.filePath) {
          return [{ page: Number(meta.anchorPage) || ai.currentPage, text: String(meta.firstUserText ?? "").slice(-60000) }];
        }
        const lease = await ai.acquireDoc();
        try {
          return (await loadSource(lease.doc, ai.filePath, stored, ai.makeRunCtx(signal, { onStatus: setStatus }))).pages;
        } finally {
          lease.release();
        }
      })() : await gather(signal, setStatus);
      const rc = ai.makeRunCtx(signal, { onStatus: setStatus });
      const blocking = blockingMissing("quiz", []);
      void blocking;
      const r = await runQuiz({ template, cfg: useCfg, inputs, pages, ctx: rc, avoid: append?.existing.map((q) => q.prompt) });
      if (!r.questions.length) throw Object.assign(new Error(`No valid questions came back (${r.rejected.length} rejected). Try again or choose a different model.`), { quizFail: true });
      const sourceFilePath = append ? append.result.filePath : ai.filePath;
      const sourcePages = append
        ? append.result.pages
        : (ai.source.mode === "text" ? [] : pages.map((page) => page.page));
      const anchorPage = append
        ? Number(append.result.meta?.anchorPage) || ai.currentPage
        : ai.currentPage;
      const pageNums = sourceFilePath
        ? [...new Set([...sourcePages, anchorPage])].sort((a, b) => a - b)
        : sourcePages;
      const label = sourceFilePath ? `page ${anchorPage}` : "Pasted text";
      const quizMode = ai.settings.persistence.overrides.quizzes ?? ai.settings.persistence.defaultMode;
      const attemptMode = ai.settings.persistence.overrides.quizResults ?? ai.settings.persistence.defaultMode;
      // A saved attempt needs its parent question set. SAVE_ALL for answer history therefore also
      // preserves the quiz record; attempts may still remain temporary when their own policy says so.
      const resultScope = append
        ? store.scopeOf(append.result.id)
        : (saveEnabled && (quizMode === "SAVE_ALL" || attemptMode === "SAVE_ALL") ? "saved" : "temp");
      const attemptScope = append
        ? ((append.result.settings?.attemptScope as "saved" | "temp") ?? resultScope)
        : (resultScope === "saved" && saveEnabled ? ai.scopeFor("quizResults") : resultScope);
      // Each generate-more operation creates a separate set in the same page group.
      // Past sets and their attempts are never merged or overwritten.
      const result = await store.createResult({
        kind: "quiz", title: `${append?.result.fileName || ai.fileName || "Quiz"} · ${label}`,
        filePath: sourceFilePath, fileName: append?.result.fileName ?? ai.fileName ?? null,
        pages: pageNums, provider: r.provider, model: r.model,
        settings: { cfg: useCfg, templateId: template.id, templateName: template.name, inputs, saveEnabled, attemptScope },
        content: null, meta: snapshotMeta(r.firstUserText, { usage: r.usage, anchorPage, sourceMode: append?.result.meta?.sourceMode ?? ai.source.mode, sourcePages: append ? (append.result.meta?.sourcePages ?? append.result.pages) : (ai.source.mode === "text" ? [] : pages.map((page) => page.page)) }),
        groupId: append?.result.groupId ?? pageResultGroupId("quiz", sourceFilePath, sourceFilePath ? [anchorPage] : []),
      }, resultScope);
      await store.addQuestions(result.id, r.questions);
      const all = await store.getQuestions(result.id);
      return { result, all, fresh: r.questions, r };
    });
    if (out) {
      finishGenJob(jobId, { status: "done", resultId: out.result.id });
      setReport({ rejected: out.r.rejected.length, warnings: out.r.warnings });
      setView({ mode: "run", result: out.result, questions: out.all, revealFrom: append ? append.existing.length : 0 });
    } else {
      finishGenJob(jobId, { status: "cancelled" });
    }
  }, [ai, fullCfg, gather, inputs, run, template, saveEnabled]);

  const setDist = (d: Difficulty, n: number) => setCfg((c) => {
    const otherTotal = DIFFICULTIES.reduce((sum, difficulty) => sum + (difficulty === d ? 0 : c.distribution[difficulty] || 0), 0);
    return { ...c, distribution: { ...c.distribution, [d]: Math.max(0, Math.min(40 - otherTotal, n)) } };
  });
  const setQuestionCount = (n: number) => {
    if (!Number.isFinite(n)) return;
    const target = Math.max(1, Math.min(40, Math.round(n)));
    setCfg((c) => ({ ...c, distribution: resizeDifficultyMix(target, c.distribution) }));
  };

  if (view.mode === "run") {
    const v = view;
    const list = v.subset ? v.questions.filter((q) => v.subset!.split(",").includes(q.id)) : v.questions;
    return (
      <div className={active ? "space-y-3 p-3" : "hidden"}>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)]/80 px-2.5 py-2">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-[var(--mg-text)]">Text direction</div>
            <div className="text-[10px] text-[var(--mg-muted)]">Applies to questions, choices, explanations &amp; follow-ups · display only</div>
          </div>
          <div className="inline-flex rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] p-0.5" role="group" aria-label="Quiz text direction">
            <button type="button" onClick={() => setTextDirPersist("ltr")} className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${textDir === "ltr" ? "bg-[var(--mg-accent)] text-white shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]"}`} aria-pressed={textDir === "ltr"}>LTR</button>
            <button type="button" onClick={() => setTextDirPersist("auto")} className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${textDir === "auto" ? "bg-[var(--mg-accent)] text-white shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]"}`} aria-pressed={textDir === "auto"}>Auto</button>
            <button type="button" onClick={() => setTextDirPersist("rtl")} className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${textDir === "rtl" ? "bg-[var(--mg-accent)] text-white shadow-sm" : "text-[var(--mg-muted)] hover:text-[var(--mg-text)]"}`} aria-pressed={textDir === "rtl"}>RTL</button>
          </div>
        </div>
        <QuizRunner revealFrom={v.subset ? undefined : v.revealFrom} key={`${v.result.id}:${v.subset ?? "all"}:${v.questions.length}`} resultId={v.result.id} title={v.result.title} questions={list}
          textDir={textDir}
          showAnswers={(v.result.settings?.cfg?.showAnswers as "after_submit" | "immediately") ?? "after_submit"} subsetLabel={v.subset ? "retry" : undefined}
          attemptScope={(v.result.settings?.attemptScope as "saved" | "temp") ?? store.scopeOf(v.result.id)} onRetry={(ids) => setView({ ...v, subset: ids.join(",") })} onMore={() => void generate({ result: v.result, existing: v.questions, count: 5 })} onExit={() => { setFollowSections([]); setExpandedFollowId(null); setView({ mode: "config" }); setReport(null); }} />
        {report && (report.rejected > 0 || report.warnings.length > 0) && !v.subset && (
          <div className="rounded-lg bg-amber-500/10 p-2.5 text-[12px] text-amber-300">
            {report.rejected > 0 && <div>{report.rejected} generated question(s) failed validation and were discarded rather than shown.</div>}
            {report.warnings.map((w, i) => <div key={i}>{w}</div>)}
          </div>
        )}
        {store.scopeOf(v.result.id) === "temp" && <div className="text-[11.5px] text-[rgb(var(--nm-dim))]">This quiz is in temporary storage. You can save it from the Saved tab when the quiz retention policy allows it.</div>}
        {busy && <div className="flex items-center gap-2 text-[12px] text-[var(--mg-muted)]"><MargynMark state="preparing" size={26} />{status}<Btn size="sm" onClick={cancel}><Square size={12} />Stop</Btn></div>}
        {error && <ErrorBanner error={error} onDismiss={() => setError(null)} handlers={{ retry: () => void generate({ result: v.result, existing: v.questions, count: 5 }), openProviders: () => ai.goTab("providers"), diagnose: () => ai.goTab("providers"), switchProvider: () => ai.goTab("providers"), changeModel: () => ai.goTab("providers") }} />}
        {!v.subset && (
          <div className="space-y-3">
            {followSections.map((s) => {
              const openCard = expandedFollowId === s.id;
              const isEditing = editingFollowId === s.id;
              const isRegen = regenFollowId === s.id;
              const questionText = (s.question || s.title || "").trim();
              return (
                <article key={s.id} className="overflow-hidden rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-surface)] shadow-[0_8px_22px_rgba(0,0,0,.08)]">
                  <button
                    type="button"
                    onClick={() => setExpandedFollowId(openCard ? null : s.id)}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-start hover:bg-[var(--mg-surface-2)]/60"
                    aria-expanded={openCard}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[rgb(var(--nm-accent)/0.10)] text-[var(--mg-accent)]">
                      <Sparkles size={13} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-semibold text-[var(--mg-text)]" dir={quizDirAttr}>{questionText || "Follow-up"}</span>
                      <span className="block text-[10px] text-[var(--mg-muted)]">Follow-up · {new Date(s.createdAt).toLocaleString()}</span>
                    </span>
                    <ChevronDown size={16} className={`shrink-0 text-[var(--mg-muted)] transition-transform ${openCard ? "rotate-180" : ""}`} />
                  </button>
                  {openCard && (
                    <div className="space-y-3 border-t border-[var(--mg-border)] px-3 py-3 sm:px-4">
                      {/* Full user question */}
                      <div className="rounded-2xl border border-[var(--mg-border)] bg-[var(--mg-bg)]/80 p-3 sm:p-3.5">
                        <div className="mb-2 flex items-center gap-2">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--mg-surface-2)] text-[var(--mg-muted)]">
                            <UserRound size={12} />
                          </span>
                          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--mg-muted)]">You asked</span>
                        </div>
                        <div
                          dir={quizDirAttr}
                          className="select-text whitespace-pre-wrap text-[13.5px] leading-[1.75] text-[var(--mg-text)]"
                          style={{ userSelect: "text", WebkitUserSelect: "text" }}
                        >
                          {questionText || "—"}
                        </div>
                      </div>

                      {/* Assistant answer — same markdown reveal pipeline as Lesson */}
                      {isEditing ? (
                        <div className="space-y-2">
                          <div className="mb-1 flex items-center gap-2 px-0.5">
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[rgb(var(--nm-accent)/0.12)] text-[var(--mg-accent)]">
                              <Sparkles size={12} />
                            </span>
                            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--mg-muted)]">Answer</span>
                          </div>
                          <TextArea rows={10} value={followDraft} onChange={(e) => setFollowDraft(e.target.value)} dir={quizDirAttr} className="text-[14px] leading-[1.85]" />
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
                              <LessonDirContext.Provider value={quizForceDir}>
                              <div dir={quizDirAttr}>
                                <Reveal text={s.content} forceDir={quizForceDir} className="select-text text-[14px] leading-[1.85]" />
                              </div>
                            </LessonDirContext.Provider>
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
            
<div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
              <FollowUpChat
                result={v.result}
                baseAssistantText={quizContextText(v.questions)}
                quick={[...QUICK]}
                placeholder="Ask about a question, e.g. “Why is option 3 wrong?”"
                forceDir={quizForceDir}
                onBusy={setChatBusy}
                onTurnComplete={onFollowTurn}
              />
            </div>
            {chatBusy && null}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={active ? "space-y-3 p-3" : "hidden"}>
      <SourcePicker />
      <div className="space-y-3 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
        <TemplatePicker
          kind="quiz"
          value={template?.id ?? ""}
          onChange={setTemplateId}
          trailing={
            <Btn variant="soft" className="shrink-0 self-center" onClick={() => setCustomPromptOpen(true)}>
              <Plus size={13} />Custom prompt
            </Btn>
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--mg-surface-2)] px-3 py-2">
          <div>
            <div className="text-[12px] font-semibold text-[var(--mg-text)]">Multiple-choice quiz</div>
            <div className="text-[11px] text-[var(--mg-muted)]">4 options per question · Exactly 1 correct answer</div>
          </div>
          <Chip tone="accent">Single answer</Chip>
        </div>
        <Field label="Output language" hint="Set in AI settings → Generation defaults (Quiz language)">
          <div className="flex items-center gap-2 rounded-lg border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-2.5 py-1.5 text-[13px] text-[var(--mg-text)]">
            <span className="min-w-0 truncate">{cfg.language?.trim() || "Persian"}</span>
          </div>
        </Field>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--mg-muted)]">Number of questions</span>
            <Chip tone="accent">{total} total</Chip>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Question count presets">
            {QUESTION_COUNT_PRESETS.map((count) => (
              <button key={count} type="button" aria-pressed={total === count} onClick={() => setQuestionCount(count)}
                className={cx("min-w-9 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors", total === count ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.16)] text-[var(--mg-text)]" : "border-[var(--mg-border)] bg-[var(--mg-surface-2)] text-[var(--mg-muted)] hover:text-[var(--mg-text)]")}>
                {count}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-[var(--mg-muted)]">Custom count (1–40)</span>
            <div className="ml-auto flex items-center gap-1">
              <Btn size="sm" variant="soft" aria-label="Decrease question count" disabled={total <= 1} onClick={() => setQuestionCount(total - 1)}><Minus size={12} /></Btn>
              <Input type="number" min={1} max={40} step={1} inputMode="numeric" aria-label="Custom number of questions" value={total}
                onChange={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isFinite(value)) setQuestionCount(value); }}
                className="w-16 text-center tabular-nums" />
              <Btn size="sm" variant="soft" aria-label="Increase question count" disabled={total >= 40} onClick={() => setQuestionCount(total + 1)}><Plus size={12} /></Btn>
            </div>
          </div>
        </div>
        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--mg-muted)]">Difficulty distribution</span>
            <span className="text-[10.5px] text-[var(--mg-muted)]">Adjust each level manually</span>
          </div>
          {/* auto-fit: wraps by available panel width when the AI assistant is narrow */}
          <div
            className="grid gap-2"
            style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 7.25rem), 1fr))" }}
          >
            {DIFFICULTIES.map((d) => (
              <div
                key={d}
                className="flex min-h-[4.75rem] flex-col items-center justify-center gap-1.5 rounded-xl border border-[var(--mg-border)] bg-[var(--mg-bg)] px-2 py-2.5 text-center"
              >
                <div className="px-0.5 text-[10.5px] leading-snug text-[var(--mg-muted)]">{DL[d]}</div>
                <div className="flex items-center justify-center gap-1">
                  <button
                    type="button"
                    aria-label={`Fewer ${DL[d]}`}
                    onClick={() => setDist(d, (cfg.distribution[d] || 0) - 1)}
                    className="rounded-md p-1 text-[var(--mg-muted)] transition-colors hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)]"
                  >
                    <Minus size={12} />
                  </button>
                  <span className="min-w-[1.25rem] text-[14px] font-semibold tabular-nums text-[var(--mg-text)]">{cfg.distribution[d] || 0}</span>
                  <button
                    type="button"
                    aria-label={`More ${DL[d]}`}
                    disabled={total >= 40}
                    onClick={() => setDist(d, (cfg.distribution[d] || 0) + 1)}
                    className="rounded-md p-1 text-[var(--mg-muted)] transition-colors hover:bg-[var(--mg-surface-2)] hover:text-[var(--mg-text)] disabled:opacity-40"
                  >
                    <Plus size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Answer review mode"><Select value={cfg.showAnswers} onChange={(e) => setCfg({ ...cfg, showAnswers: e.target.value as QuizConfig["showAnswers"] })}><option value="after_submit">After all questions are answered</option><option value="immediately">Live feedback after each answer</option></Select></Field>
        </div>
        <div className="rounded-lg bg-[var(--mg-surface-2)] px-2.5 py-1">
          <Toggle checked={cfg.includeExplanations} onChange={(v) => setCfg({ ...cfg, includeExplanations: v })} label="Include explanations" hint="Off by default. When on: state the correct option and why it is right — not a full review of every distractor." />
          {(ai.canSave("quizzes") || ai.canSave("quizResults"))
            ? <Toggle checked={saveEnabled} onChange={(v) => { if (v) setSaveEnabled(true); else { setDisableSavePhrase(""); setShowDisableSave(true); } }} label="Allow this quiz to be retained" hint={saveEnabled ? "The Quiz and Quiz Results retention rules in AI Settings decide whether this is saved automatically or waits in the Saved tab." : "Retention is disabled for this generation; this quiz and its attempts stay temporary until MARGYN closes."} />
            : <p className="px-2 py-1 text-[10.5px] text-[var(--mg-muted)]">Both Quiz and Quiz Results are set to Temporary in AI Settings. Enable one of those retention policies to save this quiz.</p>}
        </div>
        {check.errors.map((e) => <div key={e} className="text-[12px] text-red-400">{e}</div>)}
        {check.warnings.map((e) => <div key={e} className="text-[12px] text-amber-400">{e}</div>)}
        <div className="flex gap-2">
          {busy ? <Btn variant="soft" className="flex-1" onClick={cancel}><Square size={13} />Stop</Btn> : <Btn variant="primary" className="h-12 flex-1 text-[14px]" disabled={noProvider || check.errors.length > 0 || !template} onClick={() => void generate()}><Wand2 size={16} />Generate quiz</Btn>}
          <Btn
            variant="soft"
            onClick={() => window.dispatchEvent(new CustomEvent("margyn-ai-bridge-action", { detail: "export-quiz" }))}
            title="Create the Quiz ZIP and copy it to the clipboard (same as Ctrl+Q)"
            aria-label="Export and copy Quiz ZIP"
          ><ClipboardCopy size={14} />Export &amp; Copy</Btn>
        </div>
        {noProvider && <div className="text-[12px] text-amber-400">Connect Custom → BazaarLink and select a verified free model in Providers.</div>}
        {busy && <div className="flex items-center gap-2 text-[12px] text-[var(--mg-muted)]"><MargynMark state="preparing" size={26} />{status}</div>}
      </div>
      {error && <ErrorBanner error={error} onDismiss={() => setError(null)} handlers={{ retry: () => void generate(), openProviders: () => ai.goTab("providers"), diagnose: () => ai.goTab("providers"), switchProvider: () => ai.goTab("providers"), changeModel: () => ai.goTab("providers"), reducePages: () => ai.setSource({ mode: "range" }), useText: () => void ai.updateSettings({ sendPageImages: false }) }} />}
      {sets.length > 0 ? (
        <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--mg-muted)]"><History size={12} />Quiz sets for this page</div>
          <div className="space-y-1">
            {sets.map((s) => (
              <button key={s.id} onClick={() => void open(s.id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-[12.5px] hover:bg-[var(--mg-surface-2)]">
                <span className="min-w-0 flex-1 truncate text-[var(--mg-text)]" dir={textDir === "auto" ? "auto" : textDir}>{s.title}</span>
                <Chip>{s.questionCount} Q</Chip>{s.bestScore != null && <Chip tone="ok">best {Math.round(s.bestScore)}%</Chip>}
              </button>
            ))}
          </div>
        </div>
      ) : <Empty icon={<ClipboardList size={28} />} title="No quiz sets yet">Each generation creates a new quiz set. With saving enabled, questions and results are kept in your database and appear in Saved.</Empty>}
      {showDisableSave && (
        <Modal title="Disable quiz saving?" onClose={() => { setShowDisableSave(false); setDisableSavePhrase(""); }} footer={<><Btn onClick={() => { setShowDisableSave(false); setDisableSavePhrase(""); }}>Cancel</Btn><Btn variant="primary" disabled={disableSavePhrase !== "DISABLE SAVING"} onClick={() => { setSaveEnabled(false); setShowDisableSave(false); setDisableSavePhrase(""); }}>Disable saving</Btn></>}>
          <div className="space-y-2 text-[13px] text-[var(--mg-muted)]">
            <p>New quizzes, answers, scores and attempt history will no longer be saved permanently. They will remain temporary until MARGYN closes. Existing saved quizzes will not be deleted.</p>
            <p>To confirm, type <strong className="text-[var(--mg-text)]">DISABLE SAVING</strong>.</p>
            <Input autoFocus value={disableSavePhrase} onChange={(e) => setDisableSavePhrase(e.target.value)} placeholder="Type DISABLE SAVING" />
          </div>
        </Modal>
      )}
      {customPromptOpen && (
        <Modal wide title="Create a custom Quiz prompt" onClose={() => !savingCustomPrompt && setCustomPromptOpen(false)}
          footer={<><Btn onClick={() => setCustomPromptOpen(false)} disabled={savingCustomPrompt}>Cancel</Btn><Btn variant="primary" onClick={() => void saveCustomPrompt()} disabled={savingCustomPrompt || !customPromptName.trim() || !customPromptBody.trim()}>{savingCustomPrompt ? "Saving…" : "Save prompt"}</Btn></>}>
          <div className="space-y-3">
            <Field label="Prompt name"><Input autoFocus value={customPromptName} onChange={(event) => setCustomPromptName(event.target.value)} placeholder="Give your prompt a name" /></Field>
            <Field label="Prompt instructions" hint="Use {{language}} for the output language, {{question_count}} for the number of questions, {{difficulty}} for the difficulty mix, and {{page_content}} for the selected source.">
              <TextArea ref={customPromptBodyRef} rows={14} value={customPromptBody} onChange={(event) => setCustomPromptBody(event.target.value)} className="font-mono text-[12.5px]" placeholder="Write your custom Quiz prompt here…" />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_VARS.filter((variable) => variable.kinds.includes("quiz") && ["page_content", "language", "question_count", "difficulty", "choices_count", "exam_style", "additional_instructions"].includes(variable.name)).map((variable) => (
                <button key={variable.name} type="button" title={variable.hint} onClick={() => insertCustomVariable(variable.name)} className="rounded-md bg-[var(--mg-surface-2)] px-2 py-1 font-mono text-[11px] text-[var(--mg-muted)] hover:text-[var(--mg-text)]">{`{{${variable.name}}}`}</button>
              ))}
            </div>
            <p className="text-[11px] text-[var(--mg-muted)]">Saved prompts appear in the Quiz prompt list and remain available according to your AI data-storage settings. Use Manage next to the prompt list to edit, duplicate or delete them.</p>
          </div>
        </Modal>
      )}
    </div>
  );
}
