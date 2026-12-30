import type { Difficulty, QuestionFormat, QuestionType, QuizConfig, QuizQuestion } from "./types";
import { DIFFICULTIES } from "./types";
import type { Slot } from "./promptBuilder";

/* ------------------------- tolerant JSON extraction ------------------------- */

function stripFences(t: string): string {
  const m = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (m ? m[1] : t).trim();
}

function tryParse(s: string): unknown | undefined {
  try { return JSON.parse(s); } catch { /* fallthrough */ }
  try { return JSON.parse(s.replace(/,\s*([}\]])/g, "$1")); } catch { return undefined; }
}

/** Return every complete top-level {...} object found inside the "questions" array, string-aware. */
export function salvageObjects(text: string): unknown[] {
  const out: unknown[] = [];
  const key = text.search(/"questions"\s*:\s*\[/);
  let i = key >= 0 ? text.indexOf("[", key) + 1 : text.indexOf("[") + 1;
  if (i <= 0) i = 0;
  let depth = 0, start = -1, inStr = false, esc = false;
  for (; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "}") {
      depth--;
      if (depth === 0 && start >= 0) {
        const o = tryParse(text.slice(start, i + 1));
        if (o && typeof o === "object") out.push(o);
        start = -1;
      }
      if (depth < 0) depth = 0;
    }
  }
  return out;
}

export function extractQuestionObjects(text: string): { items: unknown[]; salvaged: boolean } {
  const body = stripFences(text);
  const first = Math.min(...["{", "["].map((c) => { const i = body.indexOf(c); return i < 0 ? Infinity : i; }));
  if (first !== Infinity) {
    const last = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
    const parsed = tryParse(body.slice(first, last + 1));
    if (Array.isArray(parsed)) return { items: parsed, salvaged: false };
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as any).questions))
      return { items: (parsed as any).questions, salvaged: false };
  }
  return { items: salvageObjects(body), salvaged: true };
}

/* ------------------------------ normalisation ------------------------------ */

export function normText(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u200c\u200d\u200e\u200f]/g, "") // diacritics, ZWNJ/ZWJ, bidi marks
    .replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/ە/g, "ه")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function words(s: string): Set<string> {
  return new Set(normText(s).split(" ").filter((w) => w.length > 2));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

const LABEL = /^\s*(?:\(?[A-Ha-h]|[1-8]|[آ-ی])[\).:：\-]\s+/;
export const stripChoiceLabel = (c: string) => c.replace(LABEL, "").trim();
const NO_SHUFFLE = /\b(all|none|both|neither) of the above\b|\bboth [a-e] and [a-e]\b|همه(‌| )?ی? گزینه|هیچ‌?کدام/i;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed: number) {
  let a = seed || 1;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const TYPES: QuestionType[] = ["multiple_choice","true_false","short_answer","conceptual","definition","application","scenario","comparison","calculation","essay"];
const asDiff = (d: unknown): Difficulty | null => { const s = String(d ?? "").toLowerCase().replace(/[\s-]/g, "_"); return (DIFFICULTIES as string[]).includes(s) ? (s as Difficulty) : null; };
const asType = (t: unknown): QuestionType | null => { const s = String(t ?? "").toLowerCase().replace(/[\s-]/g, "_"); return (TYPES as string[]).includes(s) ? (s as QuestionType) : null; };
const asFormat = (f: unknown): QuestionFormat | null => { const s = String(f ?? "").toLowerCase(); return s === "mcq" || s === "tf" || s === "open" ? s : null; };

export interface Rejected { raw: unknown; reasons: string[] }
export interface ParsedQuiz {
  questions: QuizQuestion[];
  rejected: Rejected[];
  warnings: string[];
  missingSlots: number[];
  salvaged: boolean;
}

let counter = 0;
const newId = () => `q_${Date.now().toString(36)}_${(counter++).toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/**
 * Validate model output. Anything malformed is REJECTED (with reasons) rather than
 * shown as if it were valid exam material.
 */

/** Ensure the explanation's stated key matches the final (post-shuffle) correct index. */
function forceCorrectKey(text: string, correctIndex: number): string {
  if (!text || correctIndex < 0) return text;
  const letter = String.fromCharCode(65 + correctIndex);
  let body = text.trim();
  // Strip a leading key claim in Persian or English so we can restate it accurately.
  body = body
    .replace(/^(?:گزینه|پاسخ)\s*(?:صحیح\s*)?[A-Da-d]\s*[:：.\-،]?\s*/u, "")
    .replace(/^(?:the\s+)?correct\s+(?:option|answer)\s*(?:is\s*)?[A-Da-d]\s*[:：.\-]?\s*/i, "")
    .replace(/^[A-Da-d]\s*[:：.\-]\s*/, "")
    .trim();
  // Prefer Persian lead when the body is predominantly Persian script.
  const persianChars = (body.match(/[\u0600-\u06FF]/g) || []).length;
  const lead = persianChars >= Math.max(8, body.length * 0.25)
    ? `گزینه ${letter} صحیح است.`
    : `Correct option: ${letter}.`;
  return body ? `${lead} ${body}` : lead;
}

export function validateQuiz(
  text: string,
  plan: Slot[],
  cfg: Pick<QuizConfig, "choicesCount" | "allowMultiple" | "includeExplanations">,
  sourceText: string,
  existing: string[] = [],
): ParsedQuiz {
  const { items, salvaged } = extractQuestionObjects(text);
  const out: QuizQuestion[] = [];
  const rejected: Rejected[] = [];
  const warnings: string[] = [];
  const srcNorm = normText(sourceText);
  const seen: { w: Set<string>; id: string }[] = existing.map((q) => ({ w: words(q), id: "existing" }));
  const bySlot = new Map(plan.map((s) => [s.slot, s]));
  const filled = new Set<number>();

  for (const raw of items) {
    const reasons: string[] = [];
    const q: any = raw && typeof raw === "object" ? raw : {};
    const slotNo = Number.isInteger(q.slot) ? (q.slot as number) : undefined;
    const slot = slotNo ? bySlot.get(slotNo) : undefined;
    if (slotNo && filled.has(slotNo)) { rejected.push({ raw, reasons: [`Slot ${slotNo} answered twice`] }); continue; }
    const prompt = typeof q.question === "string" ? q.question.trim() : typeof q.prompt === "string" ? q.prompt.trim() : "";
    if (prompt.length < 8) reasons.push("Question text is missing or too short");

    const type = slot ? slot.type : asType(q.type);
    const difficulty = slot ? slot.difficulty : asDiff(q.difficulty);
    let format: QuestionFormat | null = slot ? slot.format : asFormat(q.format);
    if (!type) reasons.push("Unknown question type");
    if (!difficulty) reasons.push("Unknown difficulty");
    if (!format) reasons.push("Unknown question format");
    const claimed = asFormat(q.format);
    if (slot && claimed && claimed !== slot.format) reasons.push(`Format "${claimed}" does not match the planned "${slot.format}"`);

    const explanation = typeof q.explanation === "string" ? q.explanation.trim() : "";
    if (cfg.includeExplanations && explanation.length < 10) reasons.push("Explanation is missing");

    const quest: Partial<QuizQuestion> = { flags: [] };
    if (format === "mcq") {
      let choices: string[] = Array.isArray(q.choices) ? q.choices.map((c: unknown) => stripChoiceLabel(String(c ?? ""))) : [];
      if (choices.length !== cfg.choicesCount) reasons.push(`Expected ${cfg.choicesCount} choices, got ${choices.length}`);
      if (choices.some((c) => !c)) reasons.push("An answer choice is empty");
      const norm = choices.map(normText);
      if (new Set(norm).size !== norm.length) reasons.push("Duplicate answer choices");
      let correct: number[] = [];
      if (q.correctIndices !== undefined) reasons.push("More than one correct answer is not supported; use correctIndex only");
      if (Number.isInteger(q.correctIndex)) correct = [q.correctIndex as number];
      else reasons.push("Exactly one integer correctIndex is required");
      if (correct.length !== 1) reasons.push("Each question must have exactly one correct answer");
      if (correct.some((n) => n < 0 || n >= choices.length)) reasons.push("Correct answer index out of range");
      if (!reasons.length) {
        const noShuffle = choices.some((c) => NO_SHUFFLE.test(c));
        let explanationText = explanation;
        if (!noShuffle) {
          const oldCorrect = correct[0];
          const r = rng(hash(prompt));
          const idx = choices.map((_, i) => i);
          for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
          const reordered = idx.map((i) => choices[i]);
          // idx[j] = old index at new position j → old i moves to idx.indexOf(i)
          correct = correct.map((c) => idx.indexOf(c)).sort((a, b) => a - b);
          choices = reordered;
        }
        // Always align the stated key with the final index (shuffle-safe).
        if (explanationText && Number.isInteger(correct[0])) {
          explanationText = forceCorrectKey(explanationText, correct[0]);
        }
        quest.choices = choices;
        quest.correct = correct;
        if (correct.length > 1) quest.flags!.push("multi-answer");
        (quest as any)._explanationRemap = explanationText;
      }
    } else if (format === "tf") {
      if (typeof q.answerTrue !== "boolean") reasons.push("True/false answer is missing");
      else quest.tf = q.answerTrue;
    } else if (format === "open") {
      const answer = typeof q.answer === "string" ? q.answer.trim() : "";
      if (answer.length < 5) reasons.push("Model answer is missing");
      quest.answer = answer;
      quest.keyPoints = Array.isArray(q.keyPoints) ? q.keyPoints.map(String).filter(Boolean).slice(0, 8) : [];
    }

    // duplicates
    const w = words(prompt);
    for (const s of seen) if (jaccard(w, s.w) >= 0.75) { reasons.push("Near-duplicate of another question"); break; }

    // evidence / grounding
    const pages = Array.isArray(q.sourcePages) ? (q.sourcePages.filter((n: unknown) => Number.isInteger(n)) as number[]) : [];
    const evidence = typeof q.evidence === "string" && q.evidence.trim() ? q.evidence.trim() : undefined;
    const flags = quest.flags!;
    if (q.needsMoreContext === true) flags.push("needs-context");
    if (evidence) {
      const ev = normText(evidence);
      if (ev.length >= 8 && srcNorm.includes(ev)) quest.evidence = evidence;
      else { flags.push("unverified"); quest.evidence = evidence; }
    } else flags.push("unverified");

    if (reasons.length) { rejected.push({ raw, reasons }); continue; }
    if (slotNo) filled.add(slotNo);
    seen.push({ w, id: String(slotNo ?? out.length) });
    const finalExplanation = typeof (quest as any)._explanationRemap === "string"
      ? (quest as any)._explanationRemap as string
      : explanation;
    delete (quest as any)._explanationRemap;
    out.push({
      id: newId(), slot: slotNo, type: type!, format: format!, difficulty: difficulty!, prompt,
      explanation: finalExplanation, sourcePages: pages, flags, ...quest,
    } as QuizQuestion);
  }
  const missingSlots = plan.filter((s) => !filled.has(s.slot)).map((s) => s.slot);
  if (salvaged && items.length) warnings.push("The response was cut off or malformed; only complete questions were kept.");
  return { questions: out, rejected, warnings, missingSlots, salvaged };
}

/** How evenly are correct answers spread over positions? (for QA + UI) */
export function answerPositionStats(qs: QuizQuestion[]): number[] {
  const n = Math.max(0, ...qs.map((q) => q.choices?.length ?? 0));
  const counts = new Array(n).fill(0);
  for (const q of qs) if (q.format === "mcq" && q.correct) for (const c of q.correct) counts[c]++;
  return counts;
}

/** Grade a response. Open questions are self-assessed by the learner (null = ungraded). */
export function isCorrect(q: QuizQuestion, answer: unknown): boolean | null {
  if (q.format === "open") return null;
  if (q.format === "tf") return typeof answer === "boolean" ? answer === q.tf : false;
  const sel = Array.isArray(answer) ? (answer as number[]) : [];
  const c = q.correct ?? [];
  return sel.length === c.length && c.every((x) => sel.includes(x));
}
