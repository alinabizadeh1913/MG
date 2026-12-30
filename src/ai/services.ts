import type { PDFDocumentProxy } from "pdfjs-dist";
import type { AiErrorInfo, AiResult, AiSettings, NormImage, NormMessage, NormRequest, ProviderMeta, QuizConfig, QuizQuestion, SourcePage } from "./types";
import type { PromptTemplate } from "./templates";
import { AiClientError, candidateChain, generateWithFallback, type Candidate, type FallbackHooks } from "./client";
import { buildLessonRequest, buildQuizRequest, formatSource, pageRangeLabel, planQuiz, type LessonInputs, type Slot, CONVERSATION_SYSTEM_SUFFIX, LESSON_SYSTEM, QUIZ_FOLLOWUP_SYSTEM, QUICK_ACTIONS } from "./promptBuilder";
import { buildCompactionRequest, estimateTokens, messageTokens, planChunks, planContext, SUMMARY_SYSTEM, usableTokens, type ChatTurn } from "./context";
import { validateQuiz } from "./quizSchema";
import { acquirePdfDoc } from "./pdfRegistry";
import { extractPages, hasUsableText, renderPageImage } from "./pdfExtract";
import * as store from "@/db/ai";

export interface RunCtx {
  settings: AiSettings;
  providers: ProviderMeta[];
  signal?: AbortSignal;
  hooks?: FallbackHooks;
  onText?: (full: string) => void;
  onStatus?: (s: string) => void;
}

const MAX_SOURCE_SNAPSHOT_CHARS = 80_000;

/* ----------------------------- source loading ----------------------------- */

export interface LoadedSource { pages: SourcePage[]; scanned: number[]; usedImages: boolean }

/**
 * Load text first, then obey the single persisted AI Settings switch for page
 * images. When enabled, every selected page is rendered (not only scanned
 * pages); when disabled, no page image is attached anywhere. Scanned pages
 * cannot be interpreted without that opt-in image path.
 */
/**
 * Reattach the original source pages to follow-up chats when the global image
 * preference is enabled. This is shared by lesson/quiz follow-up surfaces so
 * they cannot drift into different image-sending policies.
 */
export async function loadResultPageImages(result: store.AiResultRow, ctx: RunCtx): Promise<NormImage[]> {
  if (ctx.settings.sendPageImages !== true || !result.filePath) return [];
  const meta = result.meta && typeof result.meta === "object" ? result.meta : {};
  if (meta.sourceMode === "text") return [];
  // If the currently selected route cannot accept images, keep the follow-up
  // usable as a text-only conversation instead of failing the whole request.
  if (!candidateChain(ctx.settings, ctx.providers, { needImages: true }).length) return [];
  const rawSourcePages: unknown[] = Array.isArray(meta.sourcePages) ? meta.sourcePages : result.pages;
  const sourcePages: number[] = [...new Set(rawSourcePages
    .map((value) => Number(value))
    .filter((page: number) => Number.isSafeInteger(page) && page > 0))];
  if (sourcePages.length > 6) {
    throw new AiClientError({ code: "context_length", message: "PDF page images are limited to 6 pages per request. Use a result based on 6 pages or fewer, or turn off page images in AI Settings." });
  }
  if (!sourcePages.length) return [];

  const lease = await acquirePdfDoc(result.filePath);
  try {
    const invalidPages = sourcePages.filter((pageNo) => pageNo > lease.doc.numPages);
    if (invalidPages.length) {
      throw new AiClientError({ code: "bad_request", message: `The source PDF has ${lease.doc.numPages} page(s); cannot attach page image(s): ${invalidPages.join(", ")}.` });
    }
    const images: NormImage[] = [];
    for (const pageNo of sourcePages) {
      if (ctx.signal?.aborted) throw new AiClientError({ code: "cancelled", message: "Cancelled." });
      ctx.onStatus?.(`Preparing page ${pageNo} image…`);
      images.push(await renderPageImage(lease.doc, pageNo));
    }
    return images;
  } finally {
    lease.release();
  }
}

export async function loadSource(doc: PDFDocumentProxy, filePath: string, pageNos: number[], ctx: RunCtx): Promise<LoadedSource> {
  ctx.onStatus?.("Reading pages…");
  const invalidPages = pageNos.filter((page) => !Number.isSafeInteger(page) || page < 1 || page > doc.numPages);
  if (invalidPages.length) {
    throw new AiClientError({ code: "bad_request", message: `The selected PDF has ${doc.numPages} page(s). Invalid page selection: ${invalidPages.join(", ")}.` });
  }
  const pages = await extractPages(doc, filePath, pageNos, { signal: ctx.signal });
  const scanned = pages.filter((p) => !hasUsableText(p.text)).map((p) => p.page);
  const imagePreference = ctx.settings.sendPageImages === true;
  const imageRouteAvailable = imagePreference && candidateChain(ctx.settings, ctx.providers, { needImages: true }).length > 0;
  let usedImages = false;

  if (scanned.length > 0 && !imageRouteAvailable) {
    const reason = imagePreference
      ? "the selected AI route does not support image input"
      : "PDF page images are disabled globally in AI Settings";
    throw new AiClientError({
      code: "unsupported_input",
      message: `Page${scanned.length > 1 ? "s" : ""} ${scanned.join(", ")} contain scanned/image-only content, but ${reason}. Enable “Send PDF page images to AI” and choose a vision-capable model to read these pages.`,
    });
  }

  // Image transfer is opt-in and capability-aware. If the setting is on but
  // the active route is text-only, keep selectable PDF text usable as usual.
  if (imageRouteAvailable) {
    if (pages.length > 6) {
      throw new AiClientError({ code: "context_length", message: "Image reading is limited to 6 pages at a time. Select 6 pages or fewer, or turn off page images in AI Settings." });
    }
    for (const page of pages) {
      if (ctx.signal?.aborted) throw new AiClientError({ code: "cancelled", message: "Cancelled." });
      ctx.onStatus?.(`Preparing page ${page.page} image…`);
      page.image = await renderPageImage(doc, page.page);
      usedImages = true;
    }
  }
  return { pages, scanned, usedImages };
}

const budgetFor = (meta: ProviderMeta | undefined, maxOut: number) => ({ contextTokens: meta?.contextTokens ?? 32000, maxOutputTokens: maxOut });
const metaOf = (ctx: RunCtx, c: Candidate) => ctx.providers.find((p) => p.id === c.providerId);

function needImagesOf(pages: SourcePage[]) { return pages.some((p) => p.image); }

/* --------------------------------- lessons --------------------------------- */

export interface LessonRun {
  text: string;
  provider: string; model: string;
  usage: { inputTokens: number; outputTokens: number };
  truncated: boolean;
  firstUserText: string;
  parts: number;
}

export async function runLesson(args: {
  template: PromptTemplate; inputs: LessonInputs; pages: SourcePage[]; ctx: RunCtx; maxOutputTokens?: number;
}): Promise<LessonRun> {
  const { template, inputs, pages, ctx } = args;
  const chain = candidateChain(ctx.settings, ctx.providers, { needImages: needImagesOf(pages) });
  const first = chain[0];
  const contextTokens = (first && metaOf(ctx, first)?.contextTokens) ?? 32000;
  // A larger response budget helps complete long lessons without splitting them.
  const maxOut = args.maxOutputTokens ?? Math.min(12000, Math.max(4096, Math.floor(contextTokens * 0.3)));
  if (ctx.signal?.aborted) throw new AiClientError({ code: "cancelled", message: "Cancelled." });
  ctx.onStatus?.("Generating the complete lesson in one response…");
  const built = buildLessonRequest({ template, inputs, pages, maxOutputTokens: maxOut });
  const estimatedInput = estimateTokens(built.request.system ?? "") + messageTokens(built.firstUser);
  const availableInput = usableTokens({ contextTokens, maxOutputTokens: maxOut });
  if (estimatedInput > availableInput) {
    throw new AiClientError({
      code: "context_length",
      message: `The selected material is estimated at ${estimatedInput.toLocaleString()} tokens, above this model's safe single-request budget of ${availableInput.toLocaleString()} tokens. Lesson generation is kept in one response and will not split the source automatically. Select fewer pages or use a model with a larger context window.`,
    });
  }
  let partial = "";
  const r = await generateWithFallback(
    chain,
    ctx.settings,
    () => built.request,
    { signal: ctx.signal, onChunk: (d) => { partial += d; ctx.onText?.(partial); } },
    ctx.hooks,
  );
  const text = r.result.text || partial;
  ctx.onText?.(text);
  return {
    text,
    provider: r.used.providerId,
    model: r.used.model,
    usage: {
      inputTokens: r.result.usage.inputTokens ?? 0,
      outputTokens: r.result.usage.outputTokens ?? 0,
    },
    truncated: r.result.truncated,
    firstUserText: built.firstUser.text.slice(0, MAX_SOURCE_SNAPSHOT_CHARS + 6000),
    parts: 1,
  };
}

/* ---------------------------------- quizzes ---------------------------------- */

export interface QuizRun {
  questions: QuizQuestion[];
  rejected: { reasons: string[] }[];
  warnings: string[];
  missingSlots: number[];
  provider: string; model: string;
  usage: { inputTokens: number; outputTokens: number };
  firstUserText: string;
}

export async function runQuiz(args: {
  template: PromptTemplate; cfg: QuizConfig; inputs: LessonInputs; pages: SourcePage[]; ctx: RunCtx; avoid?: string[];
}): Promise<QuizRun> {
  const { template, cfg, inputs, pages, ctx } = args;
  const plan = planQuiz(cfg);
  const sourceText = pages.map((p) => p.text).join("\n");
  const chain = candidateChain(ctx.settings, ctx.providers, { needImages: needImagesOf(pages) });
  const budget = budgetFor(chain[0] && metaOf(ctx, chain[0]), 8000);
  const perChunk = Math.max(1500, usableTokens(budget) - 3500);
  const chunks = planChunks(pages, perChunk);
  const groups: Slot[][] = chunks.map(() => []);
  plan.forEach((s, i) => groups[i % chunks.length].push(s));

  const accepted: QuizQuestion[] = [];
  const rejected: { reasons: string[] }[] = [];
  const warnings: string[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  let used: Candidate | null = null;
  let firstUserText = "";
  let missing: number[] = [];

  for (let ci = 0; ci < chunks.length; ci++) {
    let todo = groups[ci];
    for (let round = 0; round < 3 && todo.length; round++) {
      if (ctx.signal?.aborted) throw new AiClientError({ code: "cancelled", message: "Cancelled." });
      ctx.onStatus?.(round === 0 ? (chunks.length > 1 ? `Writing questions (section ${ci + 1}/${chunks.length})…` : "Writing questions…") : `Replacing ${todo.length} rejected question(s)…`);
      const sub = { ...cfg, total: todo.length };
      const built = buildQuizRequest({
        template, cfg: sub, plan: todo, pages: chunks[ci].pages, inputs,
        avoidQuestions: [...(args.avoid ?? []), ...accepted.map((q) => q.prompt)],
        maxOutputTokens: Math.min(16000, 800 + todo.length * (cfg.includeExplanations ? 500 : 280)),
      });
      if (!firstUserText) firstUserText = built.firstUser.text;
      const r = await generateWithFallback(used ? [used] : chain, ctx.settings, () => built.request, { signal: ctx.signal }, ctx.hooks);
      used = r.used;
      usage.inputTokens += r.result.usage.inputTokens ?? 0;
      usage.outputTokens += r.result.usage.outputTokens ?? 0;
      const v = validateQuiz(r.result.text, todo, cfg, chunks[ci].pages.map((p) => p.text).join("\n"), accepted.map((q) => q.prompt));
      accepted.push(...v.questions);
      rejected.push(...v.rejected.map((x) => ({ reasons: x.reasons })));
      warnings.push(...v.warnings);
      const done = new Set(v.questions.map((q) => q.slot));
      todo = todo.filter((s) => !done.has(s.slot));
    }
    missing.push(...todo.map((s) => s.slot));
  }
  accepted.sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
  if (missing.length) warnings.push(`${missing.length} question(s) could not be generated validly and were left out. Generate another set to fill the gap.`);
  void sourceText;
  return { questions: accepted, rejected, warnings: [...new Set(warnings)], missingSlots: missing, provider: used!.providerId, model: used!.model, usage, firstUserText };
}

/* ------------------------------- conversation ------------------------------- */

export interface FollowUpArgs {
  conversation: store.ConversationRow;
  result: store.AiResultRow;
  /** lesson text (or quiz context) used as the first assistant turn */
  baseAssistantText: string;
  /** Original PDF pages, reattached when the global page-image setting is enabled. */
  sourceImages?: NormImage[];
  question: string;
  quickAction?: keyof typeof QUICK_ACTIONS;
  ctx: RunCtx;
}

export interface FollowUpOut { answer: string; provider: string; model: string; compacted: boolean; estimatedTokens: number; contextTokens: number; warning?: string }

export function quizContextText(qs: QuizQuestion[]): string {
  return qs.map((q, i) => {
    const ch = q.choices ? q.choices.map((c, k) => `   ${String.fromCharCode(65 + k)}) ${c}`).join("\n") : "";
    const ans = q.format === "mcq" ? `Correct: ${(q.correct ?? []).map((k) => String.fromCharCode(65 + k)).join(", ")}` : q.format === "tf" ? `Correct: ${q.tf ? "True" : "False"}` : `Model answer: ${q.answer}`;
    return `Q${i + 1} [${q.difficulty}] ${q.prompt}\n${ch}\n   ${ans}\n   Explanation: ${q.explanation}`;
  }).join("\n\n");
}


/** Detect raw quiz-schema JSON the model sometimes dumps instead of a real answer. */
function looksLikeQuizJson(text: string): boolean {
  const t = (text || "").trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return false;
  return /"slot"\s*:|"correctIndex"\s*:|"choices"\s*:|"needsMoreContext"\s*:|"type"\s*:\s*"multiple_choice"/.test(t);
}

/** Best-effort convert a leaked quiz JSON object into readable Markdown. */
function quizJsonToMarkdown(text: string): string | null {
  try {
    const raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const obj = JSON.parse(raw);
    const item = Array.isArray(obj) ? obj[0] : obj;
    if (!item || typeof item !== "object") return null;
    const lines: string[] = [];
    const q = item.question || item.prompt;
    if (q) lines.push(`## ${String(q).trim()}`, "");
    const choices = item.choices;
    if (Array.isArray(choices) && choices.length) {
      choices.forEach((c: unknown, i: number) => {
        const mark = item.correctIndex === i || (Array.isArray(item.correct) && item.correct.includes(i)) ? " ✓" : "";
        lines.push(`- **${String.fromCharCode(65 + i)}.** ${String(c)}${mark}`);
      });
      lines.push("");
    }
    if (typeof item.tf === "boolean") lines.push(`**Correct:** ${item.tf ? "True" : "False"}`, "");
    if (item.explanation) lines.push(String(item.explanation).trim(), "");
    if (item.answer) lines.push(String(item.answer).trim(), "");
    if (Array.isArray(item.sourcePages) && item.sourcePages.length) {
      lines.push(`*Source: p. ${item.sourcePages.join(", ")}*`);
    }
    const out = lines.join("\n").trim();
    return out.length > 20 ? out : null;
  } catch {
    return null;
  }
}

type ChatTurnLite = { seq: number; role: "user" | "assistant"; content: string };

/** Drop or rewrite prior assistant turns that are raw quiz JSON so the model does not keep mimicking them. */
function sanitizeQuizFollowUpTurns(turns: ChatTurnLite[]): ChatTurnLite[] {
  return turns.map((t) => {
    if (t.role !== "assistant" || !looksLikeQuizJson(t.content)) return t;
    const md = quizJsonToMarkdown(t.content);
    return {
      ...t,
      content: md || "_(Previous reply was machine JSON and was cleared. Answer the student in clear Markdown only.)_",
    };
  });
}

export async function askFollowUp(a: FollowUpArgs): Promise<FollowUpOut> {
  const { conversation, result, ctx } = a;
  const question = a.quickAction ? QUICK_ACTIONS[a.quickAction] : a.question;
  const sourceImages = Array.isArray(a.sourceImages) ? a.sourceImages : [];
  const chain = candidateChain(ctx.settings, ctx.providers, { needImages: sourceImages.length > 0 });
  if (!chain.length) {
    throw new AiClientError({
      code: sourceImages.length ? "unsupported_input" : "not_configured",
      message: sourceImages.length
        ? "PDF page images are enabled globally, but no connected image-capable model is available for this follow-up. Choose a vision-capable model/provider or turn off the global page-image setting."
        : "Connect an AI provider first.",
    });
  }
  const meta = metaOf(ctx, chain[0]);
  const maxOut = 3000;
  const budget = budgetFor(meta, maxOut);
  // Quiz generation prompts ask for JSON — never reuse them as follow-up context
  // or the model keeps emitting raw quiz schema objects instead of explanations.
  const firstText: string =
    result.kind === "quiz"
      ? `The student is reviewing a quiz titled "${result.title}". Use the quiz content below as the only exam context.`
      : ((result.meta && result.meta.firstUserText) || `Study material for "${result.title}".`);
  const firstUser: NormMessage = {
    role: "user",
    text: result.kind === "quiz"
      ? `${firstText}

## Quiz content
${a.baseAssistantText || "(no questions loaded)"}`
      : firstText,
    ...(sourceImages.length ? { images: sourceImages } : {}),
  };
  const recent = await store.getRecentMessages(conversation.id, 60);
  let turns: ChatTurn[] = [];
  if (result.kind === "lesson") turns.push({ seq: 0, role: "assistant", content: a.baseAssistantText });
  if (result.kind === "quiz" && a.baseAssistantText) {
    turns.push({
      seq: 0,
      role: "assistant",
      content: "I have the quiz questions, choices, correct answers, and explanations. Ask me anything about them — I will answer in clear Markdown, never JSON.",
    });
  }
  turns = turns.concat(recent.map((m) => ({ seq: m.seq, role: m.role, content: m.content })));
  if (result.kind === "quiz") turns = sanitizeQuizFollowUpTurns(turns as ChatTurnLite[]) as typeof turns;
  let summary = conversation.summary ? { text: conversation.summary, upToSeq: conversation.summaryUpto } : null;
  const system =
    (result.kind === "quiz" ? QUIZ_FOLLOWUP_SYSTEM : LESSON_SYSTEM) + CONVERSATION_SYSTEM_SUFFIX;
  let plan = planContext({ system, firstUser, summary, turns, question, budget });
  let compacted = false, warning: string | undefined;
  if (plan.needsCompaction) {
    ctx.onStatus?.("Summarising earlier conversation…");
    try {
      const req = buildCompactionRequest(summary?.text, plan.toSummarize, ctx.settings.language || undefined);
      const r = await generateWithFallback(chain, ctx.settings, () => req as NormRequest, { signal: ctx.signal }, ctx.hooks);
      const upTo = Math.max(...plan.toSummarize.map((t) => t.seq));
      await store.setConversationSummary(conversation.id, r.result.text.trim(), upTo);
      summary = { text: r.result.text.trim(), upToSeq: upTo };
      plan = planContext({ system, firstUser, summary, turns, question, budget });
      compacted = true;
    } catch (e) {
      if (e instanceof AiClientError && e.info.code === "cancelled") throw e;
      warning = "Older messages were left out of this answer (summary unavailable).";
    }
  }
  if (plan.tooLarge)
    throw new AiClientError({ code: "context_length", message: "The source material alone nearly fills this model's context window. Choose a model with a larger window or regenerate from fewer pages." });
  ctx.onStatus?.("Thinking…");
  let partial = "";
  const r = await generateWithFallback(chain, ctx.settings, () => ({ system, messages: plan.messages, stream: true, temperature: 0.4, maxOutputTokens: maxOut }), { signal: ctx.signal, onChunk: (d) => { partial += d; ctx.onText?.(partial); } }, ctx.hooks);
  let answerText = (r.result.text || "").trim();
  if (result.kind === "quiz" && looksLikeQuizJson(answerText)) {
    const converted = quizJsonToMarkdown(answerText);
    if (converted) {
      answerText = converted;
    } else {
      try {
        const retry = await generateWithFallback(
          chain,
          ctx.settings,
          () => ({
            system: system + "\n\nFINAL REMINDER: Output Markdown prose only. Zero JSON. Zero schema keys.",
            messages: [
              ...plan.messages,
              { role: "assistant" as const, text: answerText },
              { role: "user" as const, text: "Rewrite your last reply as clear student-facing Markdown. Do not use JSON." },
            ],
            stream: true,
            temperature: 0.25,
            maxOutputTokens: maxOut,
          }),
          {
            signal: ctx.signal,
            onChunk: (d) => {
              partial = d;
              ctx.onText?.(partial);
            },
          },
          ctx.hooks,
        );
        answerText = (retry.result.text || "").trim();
        if (looksLikeQuizJson(answerText)) {
          answerText = quizJsonToMarkdown(answerText) || "I could not format that answer cleanly. Please ask again in your own words.";
        }
      } catch {
        answerText = quizJsonToMarkdown(answerText) || "I could not format that answer cleanly. Please ask again in your own words.";
      }
    }
  }
  await store.addMessage(conversation.id, "user", question);
  await store.addMessage(conversation.id, "assistant", answerText, r.used.providerId, r.used.model);
  return { answer: answerText, provider: r.used.providerId, model: r.used.model, compacted, estimatedTokens: plan.estimatedTokens, contextTokens: meta?.contextTokens ?? 0, warning };
}

/** Snapshot of the source for self-contained saved results (bounded). */
export function snapshotMeta(firstUserText: string, extra: Record<string, unknown>) {
  const t = firstUserText.length > MAX_SOURCE_SNAPSHOT_CHARS + 6000 ? firstUserText.slice(0, MAX_SOURCE_SNAPSHOT_CHARS + 6000) : firstUserText;
  return { ...extra, firstUserText: t };
}

export { pageRangeLabel, formatSource, estimateTokens };
export type { AiErrorInfo, AiResult };
