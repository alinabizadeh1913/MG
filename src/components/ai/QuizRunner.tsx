"use client";
import { MargynMark } from "./reveal";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, CheckCircle2, ClipboardList, Flag, RotateCcw, Sparkles, XCircle, AlertTriangle } from "lucide-react";
import type { QuizQuestion } from "@/ai/types";
import { isCorrect } from "@/ai/quizSchema";
import * as store from "@/db/ai";
import { LessonDirContext, MarkdownView } from "./Markdown";
import { Btn, Chip, TextArea, Modal, cx } from "./ui";

type Answer = number[] | boolean | string;
const DIFF_LABEL: Record<string, string> = { easy: "Easy", normal: "Medium", hard: "Hard", very_hard: "Very hard / Extreme", expert: "Olympiad / Genius / Research" };
const TYPE_LABEL = (t: string) => t.replace(/_/g, " ");
const fmtTime = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

export interface RunnerProps {
  resultId: string;
  title: string;
  questions: QuizQuestion[];
  showAnswers: "after_submit" | "immediately";
  /** restart with only these question ids (retry incorrect) */
  subsetLabel?: string;
  /** where attempts are stored (persistence setting for quiz results) */
  attemptScope?: "saved" | "temp";
  /** Display-only text direction for stems, choices, explanations (mirrors lesson notes). */
  textDir?: "rtl" | "ltr" | "auto";
  onRetry: (ids: string[]) => void;
  onMore: () => void;
  onExit: () => void;
}

export function QuizRunner({ resultId, title, questions, showAnswers, subsetLabel, attemptScope = "saved", textDir = "auto", onRetry, onMore, onExit, revealFrom }: RunnerProps & { revealFrom?: number }) {
  const forceDir: "rtl" | "ltr" | null = textDir === "auto" ? null : textDir;
  const dirAttr: "rtl" | "ltr" | "auto" = textDir === "auto" ? "auto" : textDir;
  // Questions arrive already validated; this only staggers how they are presented.
  const [shown, setShown] = useState(() => revealFrom ?? questions.length);
  useEffect(() => {
    if (shown >= questions.length) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(questions.length); return; }
    const t = setTimeout(() => setShown((n) => n + 1), 140);
    return () => clearTimeout(t);
  }, [shown, questions.length]);
  const [attemptId, setAttemptId] = useState(() => store.aiId("at"));
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [selfGrade, setSelfGrade] = useState<Record<string, boolean>>({});
  const [finished, setFinished] = useState<null | { endedAt: number }>(null);
  const [now, setNow] = useState(() => Date.now());
  const [history, setHistory] = useState<store.AttemptRow[]>([]);
  const [resumed, setResumed] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // Anti-cheat: while an assessment session is live, the source slide stays
  // locked. Unlock ONLY via "Finish and show results" or confirmed Back.
  // Pure review of an already-finished quiz (no unfinished attempt) stays open.
  const [proctorOn, setProctorOn] = useState(true);
  const [confirmExit, setConfirmExit] = useState(false);
  useEffect(() => {
    const locked = proctorOn && !finished;
    window.dispatchEvent(new CustomEvent("margyn-quiz-proctor", { detail: { active: locked } }));
    return () => {
      window.dispatchEvent(new CustomEvent("margyn-quiz-proctor", { detail: { active: false } }));
    };
  }, [proctorOn, finished]);

  // resume an unfinished attempt (full quiz only)
  useEffect(() => {
    let live = true;
    (async () => {
      const hist = await store.listAttempts(resultId, 10);
      if (!live) return;
      setHistory(hist);
      if (subsetLabel) {
        setProctorOn(true);
        return;
      }
      const u = await store.getUnfinishedAttempt(resultId);
      if (!live) return;
      if (u) {
        const ids = new Set(questions.map((q) => q.id));
        const a = Object.fromEntries(Object.entries(u.answers).filter(([k]) => ids.has(k))) as Record<string, Answer>;
        if (Object.keys(a).length) {
          setAttemptId(u.id); setStartedAt(u.startedAt); setAnswers(a); setMarked(new Set(u.marked));
          if (showAnswers === "immediately") setRevealed(new Set(Object.keys(a)));
          setResumed(true);
          setProctorOn(true);
          return;
        }
      }
      const hasFinished = hist.some((h) => h.finishedAt != null);
      // Review of a completed quiz: no lock. Brand-new / incomplete session: lock.
      setProctorOn(!hasFinished);
    })().catch(() => {});
    return () => { live = false; };
  }, [resultId, showAnswers]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (finished) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [finished]);

  const q = questions[idx];
  const done = (qq: QuizQuestion) => answers[qq.id] !== undefined && (qq.format !== "open" || String(answers[qq.id]).trim() !== "");

  // debounced autosave of an in-progress attempt
  const saveT = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (finished || (!Object.keys(answers).length && !marked.size)) return;
    if (saveT.current) clearTimeout(saveT.current);
    saveT.current = setTimeout(() => {
      store.saveAttempt({ id: attemptId, resultId, answers: answers as any, marked: [...marked], score: null, scorePenalty: null, correct: null, total: null, durationMs: null, startedAt, finishedAt: null }, attemptScope).catch(() => {});
    }, 900);
    return () => { if (saveT.current) clearTimeout(saveT.current); };
  }, [answers, marked, finished, attemptId, resultId, startedAt]);

  const grade = useCallback((qq: QuizQuestion): boolean | null => {
    if (qq.format === "open") return selfGrade[qq.id] ?? null;
    // Open-response questions are self-graded above. Unanswered objective
    // questions remain blank (null), not wrong.
    if (answers[qq.id] === undefined) return null;
    return isCorrect(qq, answers[qq.id]);
  }, [answers, selfGrade]);

  const summary = useMemo(() => {
    if (!finished) return null;
    let correct = 0, graded = 0;
    const by: Record<string, { c: number; n: number }> = {};
    const wrong: string[] = [];
    for (const qq of questions) {
      const g = grade(qq);
      if (g === null) continue;
      graded++; if (g) correct++; else wrong.push(qq.id);
      const b = (by[qq.difficulty] ??= { c: 0, n: 0 }); b.n++; if (g) b.c++;
    }
    const incorrect = graded - correct;
    const blank = questions.length - graded;
    const total = questions.length;
    // Denominator is total questions so blanks dilute the score (standard exam practice).
    const regularPct = total ? (correct / total) * 100 : 0;
    // Wrong answers only: −1/3 each; blanks contribute 0.
    const penaltyPct = total ? ((correct - incorrect / 3) / total) * 100 : 0;
    return { correct, incorrect, graded, blank, wrong, by, pct: regularPct, penaltyPct, ungraded: blank, ms: finished.endedAt - startedAt };
  }, [finished, questions, grade, startedAt]);

  const setAns = (qq: QuizQuestion, a: Answer) => {
    setProctorOn(true); // first answer starts a live attempt → lock source page
    setAnswers((p) => ({ ...p, [qq.id]: a }));
  };
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (advanceTimer.current) clearTimeout(advanceTimer.current); }, []);
  /** Record answer and auto-advance to the next question (Prev/Next remain available for review). */
  const goNextAfterAnswer = (qq: QuizQuestion) => {
    const cur = questions.findIndex((x) => x.id === qq.id);
    if (cur < 0 || cur >= questions.length - 1) return; // last question: stay so user can Finish
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    // Brief pause when live feedback is on so the selection flash is visible
    const delay = showAnswers === "immediately" ? 420 : 160;
    advanceTimer.current = setTimeout(() => {
      setIdx(cur + 1);
    }, delay);
  };
  const pick = (qq: QuizQuestion, i: number) => {
    if (finished || revealed.has(qq.id)) return;
    setAns(qq, [i]);
    if (showAnswers === "immediately") setRevealed((r) => new Set(r).add(qq.id));
    goNextAfterAnswer(qq);
  };
  const pickTf = (qq: QuizQuestion, v: boolean) => {
    if (finished || revealed.has(qq.id)) return;
    setAns(qq, v);
    if (showAnswers === "immediately") setRevealed((r) => new Set(r).add(qq.id));
    goNextAfterAnswer(qq);
  };
  const submit = async () => {
    // Allow finish with blanks — unanswered questions are not treated as wrong.
    const endedAt = Date.now();
    setFinished({ endedAt });
    let correct = 0, graded = 0;
    for (const qq of questions) {
      const g = grade(qq);
      if (g === null) continue;
      graded++;
      if (g) correct++;
    }
    const incorrect = graded - correct;
    const total = questions.length;
    const score = total ? (correct / total) * 100 : 0;
    const scorePenalty = total ? ((correct - incorrect / 3) / total) * 100 : 0;
    await store.saveAttempt({ id: attemptId, resultId, answers: answers as any, marked: [...marked], score, scorePenalty, correct, total, durationMs: endedAt - startedAt, startedAt, finishedAt: endedAt }, attemptScope).catch(() => {});
    setHistory(await store.listAttempts(resultId, 10).catch(() => []));
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
    if (e.key === "ArrowRight") { setIdx((i) => Math.min(questions.length - 1, i + 1)); e.preventDefault(); }
    else if (e.key === "ArrowLeft") { setIdx((i) => Math.max(0, i - 1)); e.preventDefault(); }
    else if (q?.choices && /^[1-9]$/.test(e.key) && +e.key <= q.choices.length) { pick(q, +e.key - 1); e.preventDefault(); }
    else if (q?.format === "tf" && !finished && !revealed.has(q.id) && (e.key.toLowerCase() === "t" || e.key.toLowerCase() === "f")) { pickTf(q, e.key.toLowerCase() === "t"); e.preventDefault(); }
  };

  if (!q) return null;
  const show = !!finished || revealed.has(q.id);
  const unanswered = questions.filter((x) => !done(x)).length;
  const answered = questions.length - unanswered;
  const g = show ? grade(q) : null;

  return (
    <LessonDirContext.Provider value={forceDir}>
    <div ref={box} tabIndex={0} onKeyDown={onKey} className="space-y-3 outline-none">
      <div dir="ltr" className="flex items-center gap-2 rounded-xl border border-[var(--mg-border)] bg-[linear-gradient(135deg,var(--mg-surface),var(--mg-bg))] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,.035)]">
        <Btn size="sm" onClick={() => {
          if (finished || !proctorOn) onExit();
          else setConfirmExit(true);
        }}><ArrowLeft size={12} />Back</Btn>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[rgb(var(--nm-accent)/.13)] text-[var(--mg-accent)]"><ClipboardList size={15} /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-semibold uppercase tracking-[.14em] text-[var(--mg-muted)]">Assessment session</div>
          <div className="truncate text-[13px] font-semibold text-[var(--mg-text)]" dir="ltr">{title}{subsetLabel ? ` · ${subsetLabel}` : ""}</div>
        </div>
        <Chip tone={finished ? "ok" : "accent"} title="Answered questions">{finished ? "Completed" : `${answered}/${questions.length} answered`}</Chip>
        <Chip title="Elapsed time">{fmtTime((finished ? finished.endedAt : now) - startedAt)}</Chip>
      </div>
      {resumed && !finished && <div className="text-[11.5px] text-[var(--mg-muted)]">Resumed your unfinished attempt.</div>}

      {finished && summary && (
        <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
          <div className="flex items-end gap-3">
            <div className="text-[34px] font-bold leading-none text-[var(--mg-text)]">{Math.round(summary.pct)}%</div>
            <div className="pb-1 text-[12px] text-[var(--mg-muted)]">{summary.correct} correct · {summary.incorrect} incorrect · {summary.ungraded} blank · {fmtTime(summary.ms)}</div>
          </div>
          <div className="mt-3 rounded-lg bg-[var(--mg-bg)] p-2.5">
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">Answer key</div>
            <div className="grid grid-cols-5 gap-1 text-[12px]">
              {questions.map((item, i) => <div key={item.id} className="rounded-md bg-[var(--mg-surface-2)] px-1.5 py-1"><span className="text-[var(--mg-muted)]">{i + 1}.</span> <strong className="text-emerald-400">{String.fromCharCode(65 + (item.correct?.[0] ?? 0))}</strong></div>)}
            </div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5 text-[12px]">
            <div className="col-span-2 grid grid-cols-2 gap-1.5">
              <div className="rounded-lg bg-[var(--mg-surface-2)] px-2 py-1.5"><div className="text-[10px] text-[var(--mg-muted)]">Standard score</div><div className="text-[16px] font-semibold text-[var(--mg-text)]">{summary.pct.toFixed(2)}%</div></div>
              <div className="rounded-lg bg-[var(--mg-surface-2)] px-2 py-1.5"><div className="text-[10px] text-[var(--mg-muted)]">1/3 negative marking</div><div className={cx("text-[16px] font-semibold", summary.penaltyPct < 0 ? "text-red-400" : "text-[var(--mg-text)]")}>{summary.penaltyPct.toFixed(2)}%</div></div>
            </div>
            {Object.entries(summary.by).map(([d, v]) => <div key={d} className="flex justify-between rounded-lg bg-[var(--mg-surface-2)] px-2 py-1"><span>{DIFF_LABEL[d] ?? d}</span><span className="text-[var(--mg-text)]">{v.c}/{v.n}</span></div>)}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {summary.wrong.length > 0 && <Btn variant="primary" size="sm" onClick={() => onRetry(summary.wrong)}><RotateCcw size={12} />Retry {summary.wrong.length} incorrect</Btn>}
            <Btn size="sm" variant="soft" onClick={onMore}><Sparkles size={12} />Generate another set</Btn>
          </div>
          {history.length > 1 && <div className="mt-3 text-[11px] text-[rgb(var(--nm-dim))]">Previous attempts: {history.filter((h) => h.finishedAt && h.id !== attemptId).slice(0, 5).map((h) => `${Math.round(h.score ?? 0)}% / ${Math.round(h.scorePenalty ?? 0)}% (-1/3)`).join(" · ") || "—"}</div>}
        </div>
      )}

      {/* navigator */}
      {shown < questions.length && <MargynMark state="receiving" size={18} label={`Adding questions ${shown} of ${questions.length}`} />}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Question navigator">
        {questions.slice(0, shown).map((x, i) => {
          const gr = finished || revealed.has(x.id) ? grade(x) : null;
          return (
            <button key={x.id} data-new={revealFrom !== undefined && i >= revealFrom ? "" : undefined} onClick={() => setIdx(i)} aria-label={`Question ${i + 1}${done(x) ? ", answered" : ""}${marked.has(x.id) ? ", marked" : ""}`} aria-current={i === idx}
              className={cx("relative h-7 min-w-7 rounded-md px-1.5 text-[11.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)]",
                i === idx ? "ring-2 ring-[var(--mg-accent)]" : "",
                gr === true ? "bg-emerald-500/25 text-emerald-300" : gr === false ? "bg-red-500/25 text-red-300" : done(x) ? "bg-[rgb(var(--nm-accent)/0.25)] text-[var(--mg-text)]" : "bg-[var(--mg-surface-2)] text-[var(--mg-muted)]")}>
              {i + 1}{marked.has(x.id) && <Flag size={8} className="absolute -right-0.5 -top-0.5 fill-amber-400 text-amber-400" />}
            </button>
          );
        })}
      </div>
      {!finished && <div className="text-[11px] text-[var(--mg-muted)]">{unanswered > 0
        ? `${unanswered} unanswered — you can skip them and finish (blanks score 0; wrong answers −1/3 on the penalty scale).`
        : "All questions answered. Finish to see both score calculations and the complete answer review."}</div>}
      {!finished && <div className="h-1 overflow-hidden rounded bg-[var(--mg-surface-2)]" aria-label="Progress"><div className="h-full bg-[var(--mg-accent)] transition-all" style={{ width: `${(answered / questions.length) * 100}%` }} /></div>}

      {/* question */}
      <div className="rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface)] p-3">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <Chip tone="accent">Q{idx + 1} / {questions.length}</Chip>
          <Chip>{DIFF_LABEL[q.difficulty] ?? q.difficulty}</Chip>
          <Chip>{TYPE_LABEL(q.type)}</Chip>
          {q.flags.includes("unverified") && <Chip tone="warn" title="The supporting quotation could not be found in the page text. Treat this answer with care."><AlertTriangle size={10} />Not verified against the page</Chip>}
          {q.flags.includes("needs-context") && <Chip tone="warn" title="The model reported that the selected material may not fully support this question.">May need more context</Chip>}
          <span className="flex-1" />
          {!finished && <Btn size="sm" onClick={() => setMarked((m) => { const n = new Set(m); n.has(q.id) ? n.delete(q.id) : n.add(q.id); return n; })} aria-pressed={marked.has(q.id)}>{marked.has(q.id) ? <BookmarkCheck size={12} /> : <Bookmark size={12} />}{marked.has(q.id) ? "Marked" : "Mark"}</Btn>}
        </div>
        <div dir={dirAttr} className="text-[14px] font-medium leading-relaxed text-[var(--mg-text)]">{q.prompt}</div>

        <div className="mt-3 space-y-1.5">
          {q.format === "mcq" && q.choices!.map((c, i) => {
            const sel = ((answers[q.id] as number[] | undefined) ?? []).includes(i);
            const isRight = q.correct!.includes(i);
            const style = show ? (isRight ? "border-emerald-500/60 bg-emerald-500/10" : sel ? "border-red-500/60 bg-red-500/10" : "border-[var(--mg-border)]") : sel ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.12)]" : "border-[var(--mg-border)] hover:bg-[var(--mg-surface-2)]";
            return (
              <button key={i} onClick={() => pick(q, i)} disabled={show} role="radio" aria-checked={sel}
                className={cx("flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-start text-[13px] text-[var(--mg-text)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)]", style)}>
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--mg-surface-2)] text-[11px] font-semibold">{String.fromCharCode(65 + i)}</span>
                <span dir={dirAttr} className="min-w-0 flex-1">{c}</span>
                {show && isRight && <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-400" />}
                {show && sel && !isRight && <XCircle size={15} className="mt-0.5 shrink-0 text-red-400" />}
              </button>
            );
          })}
          {q.format === "tf" && [true, false].map((v) => {
            const sel = answers[q.id] === v;
            const right = q.tf === v;
            const style = show ? (right ? "border-emerald-500/60 bg-emerald-500/10" : sel ? "border-red-500/60 bg-red-500/10" : "border-[var(--mg-border)]") : sel ? "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.12)]" : "border-[var(--mg-border)] hover:bg-[var(--mg-surface-2)]";
            return <button key={String(v)} disabled={show} role="radio" aria-checked={sel} onClick={() => pickTf(q, v)} className={cx("w-full rounded-lg border px-2.5 py-2 text-start text-[13px] text-[var(--mg-text)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--mg-accent)]", style)}>{v ? "True" : "False"}</button>;
          })}
          {q.format === "open" && <TextArea rows={4} disabled={!!finished} value={(answers[q.id] as string) ?? ""} onChange={(e) => setAns(q, e.target.value)} placeholder="Write your answer…" aria-label="Your answer" />}
        </div>

        {show && (
          <div className="mt-3 space-y-2 rounded-lg bg-[var(--mg-bg)] p-2.5">
            {q.format === "open" && (
              <>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">Model answer</div>
                <div dir={dirAttr} className="text-[13px] text-[var(--mg-text)]">{q.answer}</div>
                {q.keyPoints && q.keyPoints.length > 0 && <ul dir={dirAttr} className="list-disc space-y-0.5 ps-5 text-[12.5px] text-[var(--mg-muted)]">{q.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>}
                <div className="flex items-center gap-1.5 pt-1 text-[12px]">How did you do?
                  <Btn size="sm" variant={selfGrade[q.id] === true ? "primary" : "soft"} onClick={() => setSelfGrade((s) => ({ ...s, [q.id]: true }))}>I got it</Btn>
                  <Btn size="sm" variant={selfGrade[q.id] === false ? "primary" : "soft"} onClick={() => setSelfGrade((s) => ({ ...s, [q.id]: false }))}>I missed it</Btn>
                </div>
              </>
            )}
            {g !== null && q.format !== "open" && <div className={cx("text-[12px] font-semibold", g ? "text-emerald-400" : "text-red-400")}>{answers[q.id] === undefined ? "Not answered" : g ? "Correct" : "Incorrect"}</div>}
            {q.explanation && <div><div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">Explanation</div><MarkdownView text={q.explanation} /></div>}
            {(q.evidence || q.sourcePages.length > 0) && <div dir={dirAttr} className="text-[11.5px] text-[rgb(var(--nm-dim))]">{q.sourcePages.length > 0 && <>Source: p. {q.sourcePages.join(", ")}. </>}{q.evidence && <span>“{q.evidence}”</span>}</div>}
          </div>
        )}

        <div className="mt-3 flex items-center gap-1.5">
          <Btn size="sm" onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0}><ArrowLeft size={12} />Prev</Btn>
          <Btn size="sm" onClick={() => setIdx((i) => Math.min(questions.length - 1, i + 1))} disabled={idx === questions.length - 1}>Next<ArrowRight size={12} /></Btn>
          <span className="flex-1" />
          {!finished && <Btn size="sm" variant="primary" onClick={() => void submit()}>Finish and show results</Btn>}
        </div>
      </div>

      {confirmExit && (
        <Modal title="Leave assessment?" onClose={() => setConfirmExit(false)} footer={
          <div className="flex justify-end gap-2">
            <Btn size="sm" onClick={() => setConfirmExit(false)}>Stay</Btn>
            <Btn size="sm" variant="primary" onClick={() => { setConfirmExit(false); setProctorOn(false); onExit(); }}>Leave</Btn>
          </div>
        }>
          <p className="text-[13px] leading-relaxed text-[var(--mg-muted)]">
            Your progress on answered questions is saved, but the source page will unlock and this session will close. Are you sure you want to go back?
          </p>
        </Modal>
      )}

    </div>
    </LessonDirContext.Provider>
  );
}
