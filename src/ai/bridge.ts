/**
 * MARGYN AI Bridge — External Import Engine (provider-independent).
 *
 * This module parses clipboard content produced by external AIs (ChatGPT, Claude,
 * Gemini, etc.) into native Lesson / Quiz structures. It MUST remain fully local:
 * no Provider, API key, HTTP, model selection, or network checks of any kind.
 */

import type { Difficulty, QuestionFormat, QuestionType, QuizQuestion } from "./types";
import { DIFFICULTIES } from "./types";

export interface BridgeQuizParseResult {
  questions: QuizQuestion[];
  /** Hard errors that blocked one or more questions (those questions are omitted). */
  errors: string[];
  /** Soft issues that do not block import (shown in preview). */
  warnings: string[];
  title?: string;
  /** True when at least one question needs human review before trusting answers. */
  needsReview: boolean;
}

export interface BridgeLessonParseResult {
  content: string;
  errors: string[];
  warnings: string[];
}

const TYPES: QuestionType[] = [
  "multiple_choice", "true_false", "short_answer", "conceptual", "definition",
  "application", "scenario", "comparison", "calculation", "essay",
];
const FORMATS: QuestionFormat[] = ["mcq", "tf", "open"];
const DIFFICULTY_ALIASES: Record<string, Difficulty> = {
  easy: "easy",
  normal: "normal",
  medium: "normal",
  hard: "hard",
  very_hard: "very_hard",
  "very hard": "very_hard",
  expert: "expert",
};

const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const normalizeDigits = (value: string) =>
  value.replace(/[۰-۹٠-٩]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩".indexOf(digit) % 10));

/** Map letter / Persian / digit labels onto canonical A–D (or "1"–"4" → A–D). */
const optionLabel = (value: string): string => {
  const normalized = value.trim().toUpperCase();
  const aliases: Record<string, string> = {
    الف: "A", أ: "A", ا: "A",
    ب: "B", پ: "B",
    ج: "C", چ: "C",
    د: "D",
    "1": "A", "۲": "A", "٢": "A",
    "2": "B", "۳": "B", "٣": "B",
    "3": "C", "۴": "C", "٤": "C",
    "4": "D", "۵": "D", "٥": "D",
  };
  if (aliases[normalized]) return aliases[normalized];
  if (aliases[value.trim()]) return aliases[value.trim()];
  // Numeric 1–4 after digit normalization
  const num = normalizeDigits(value.trim());
  if (/^[1-4]$/.test(num)) return String.fromCharCode(64 + Number(num));
  return normalized;
};

function parseJsonPayload(raw: string): any {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = Math.min(...[trimmed.indexOf("{"), trimmed.indexOf("[")].filter((n) => n >= 0));
  if (!Number.isFinite(start)) throw new Error("Clipboard does not contain a JSON Quiz.");
  const end = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  if (end < start) throw new Error("The Quiz JSON is incomplete.");
  return JSON.parse(trimmed.slice(start, end + 1));
}

/**
 * Parse a Markdown-formatted quiz from external AIs.
 * Supports A/B/C/D, a/b/c/d, الف/ب/ج/د, 1/2/3/4, (A) style, and common answer phrases.
 * Never guesses the correct answer from option order.
 */
function parseMarkdownQuiz(
  raw: string,
  options: { requireExplanations?: boolean } = {},
): BridgeQuizParseResult {
  raw = normalizeDigits(raw);
  const title = clean(raw.match(/^#\s+(.+)$/m)?.[1]);
  const starts: RegExpMatchArray[] = [];
  for (const m of raw.matchAll(/^\s*(?:#{2,6}\s*)?(?:question\s+|سؤال\s+|q\s+)(\d+)[.)：:]\s*(.+)$/gim)) {
    starts.push(m);
  }
  for (const m of raw.matchAll(/^\s*(?:#{2,6}\s*)?(\d+)[.:：]\s*(.+)$/gim)) {
    // Skip if already captured as "Question N"
    if (starts.some((s) => s.index === m.index)) continue;
    starts.push(m);
  }
  starts.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  if (!starts.length) {
    return {
      questions: [],
      errors: ["Clipboard is neither valid Quiz JSON nor a supported numbered Markdown Quiz."],
      warnings: [],
      needsReview: false,
    };
  }
  if (starts.length > 100) {
    return {
      questions: [],
      errors: ["Quiz must contain no more than 100 questions."],
      warnings: [],
      needsReview: false,
    };
  }

  const questions: QuizQuestion[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  let needsReview = false;

  starts.forEach((match, index) => {
    const begin = (match.index ?? 0) + match[0].length;
    const end = index + 1 < starts.length ? (starts[index + 1].index ?? raw.length) : raw.length;
    const block = raw.slice(begin, end).replace(/\*\*/g, "");
    const choices: string[] = [];
    const labels: string[] = [];

    // Options: (A), A), A., A:, الف), 1), 1., گزینه اول, etc.
    const optionRx =
      /^\s*(?:[-*•]\s*)?(?:\(([A-Da-d]|الف|ب|ج|د|[1-4])\)|([A-Da-d]|الف|ب|ج|د|[1-4])[).:：]|گزینه\s*(اول|دوم|سوم|چهارم)|option\s*(first|second|third|fourth))\s*(.+)$/gim;
    let option: RegExpExecArray | null;
    while ((option = optionRx.exec(block))) {
      let labelRaw = option[1] || option[2] || option[3] || option[4] || "";
      const ordinalMap: Record<string, string> = {
        اول: "A", first: "A",
        دوم: "B", second: "B",
        سوم: "C", third: "C",
        چهارم: "D", fourth: "D",
      };
      if (ordinalMap[labelRaw.toLowerCase()]) labelRaw = ordinalMap[labelRaw.toLowerCase()];
      labels.push(optionLabel(labelRaw));
      choices.push((option[5] || "").trim());
    }

    // Correct answer phrases (EN + FA). Do not infer from position.
    const answerMatch = block.match(
      /^\s*(?:[-*•]\s*)?(?:\*\*)?(?:correct(?:\s+answer)?|answer\s*key|answer|correct|پاسخ\s*صحیح|گزینه\s*صحیح|گزینه\s*درست|پاسخ|جواب)(?:\*\*)?\s*[:：=\-]?\s*(?:گزینه\s*|option\s*)?([A-Da-d]|الف|ب|ج|د|[1-4]|اول|دوم|سوم|چهارم|first|second|third|fourth)(?=\s|$|[.،,])/im,
    );
    const explanationMatch = block.match(
      /^\s*(?:\*\*)?(?:explanation|why|reason|توضیح|دلیل)(?:\*\*)?\s*[:：]\s*([\s\S]*?)(?=^\s*(?:difficulty|سطح\s*دشواری)\s*[:：]|$)/im,
    );
    const difficultyMatch = block.match(
      /^\s*(?:difficulty|سطح\s*دشواری)\s*[:：]\s*([\p{L}_ ]+)/imu,
    );
    const markdownDifficulty = difficultyMatch
      ? DIFFICULTY_ALIASES[difficultyMatch[1].trim().toLowerCase()]
      : "normal";
    const prompt = clean(match[2]).replace(/\*\*/g, "");
    let correctLabel = answerMatch ? optionLabel(answerMatch[1]) : undefined;
    if (correctLabel && !["A", "B", "C", "D"].includes(correctLabel)) {
      const ord: Record<string, string> = {
        اول: "A", FIRST: "A",
        دوم: "B", SECOND: "B",
        سوم: "C", THIRD: "C",
        چهارم: "D", FOURTH: "D",
      };
      correctLabel = ord[correctLabel] || ord[answerMatch![1].trim()] || correctLabel;
    }
    const correctIndex = correctLabel ? labels.indexOf(correctLabel) : -1;
    const explanation = clean(explanationMatch?.[1]).replace(/\n{3,}/g, "\n\n");
    const n = index + 1;

    const questionErrors: string[] = [];
    if (!prompt) questionErrors.push(`Question ${n}: missing question text.`);
    if (
      choices.length !== 4 ||
      choices.some((c) => !c) ||
      new Set(labels).size !== 4 ||
      labels.some((l) => !["A", "B", "C", "D"].includes(l))
    ) {
      questionErrors.push(
        `Question ${n}: Markdown MCQ requires four uniquely labelled A–D / الف–د / 1–4 options.`,
      );
    }
    if (difficultyMatch && !markdownDifficulty) {
      questionErrors.push(`Question ${n}: unsupported Markdown difficulty.`);
    }
    if (correctIndex < 0) {
      questionErrors.push(
        `Question ${n}: missing or invalid explicit correct-answer label (will not guess from option order).`,
      );
    }
    if (options.requireExplanations !== false && !explanation) {
      questionErrors.push(`Question ${n}: missing explanation.`);
    }

    if (questionErrors.length) {
      errors.push(...questionErrors);
      needsReview = true;
      return;
    }

    questions.push({
      id: `bridge_md_${Date.now().toString(36)}_${index}`,
      type: "multiple_choice",
      format: "mcq",
      difficulty: markdownDifficulty || "normal",
      prompt,
      choices,
      correct: [correctIndex],
      explanation,
      sourcePages: [],
      flags: [],
    });
  });

  // Partial acceptance: keep valid questions even when some failed.
  if (!questions.length && errors.length) {
    return { questions: [], errors, warnings, needsReview: true, title: title || undefined };
  }
  if (errors.length) {
    warnings.push(
      `${errors.length} question(s) could not be imported and need review. ${questions.length} valid question(s) were accepted.`,
    );
  }
  return {
    questions,
    errors,
    warnings,
    needsReview: needsReview || errors.length > 0,
    title: title || undefined,
  };
}

/** Strict, non-guessing importer for the native MARGYN QuizQuestion contract. */
export function parseBridgeQuiz(
  raw: string,
  options: { requireExplanations?: boolean; allowedSourcePages?: number[] } = {},
): BridgeQuizParseResult {
  let parsed: any;
  try {
    parsed = parseJsonPayload(raw);
  } catch {
    return parseMarkdownQuiz(raw, options);
  }

  const items = Array.isArray(parsed)
    ? parsed
    : parsed && Array.isArray(parsed.questions)
      ? parsed.questions
      : null;
  if (!items) {
    return {
      questions: [],
      errors: ["Expected a JSON array or an object containing a questions array."],
      warnings: [],
      needsReview: false,
    };
  }
  if (!items.length || items.length > 100) {
    return {
      questions: [],
      errors: ["Quiz must contain between 1 and 100 questions."],
      warnings: [],
      needsReview: false,
    };
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const questions: QuizQuestion[] = [];
  const seenPrompts = new Set<string>();
  let needsReview = false;

  items.forEach((item: any, index: number) => {
    const n = index + 1;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`Question ${n}: expected an object.`);
      needsReview = true;
      return;
    }
    const prompt = clean(item.prompt ?? item.question ?? item.text);
    const typeRaw = clean(
      item.type || (item.tf != null || item.answerTrue != null ? "true_false" : "multiple_choice"),
    ).toLowerCase();
    const type = TYPES.includes(typeRaw as QuestionType) ? (typeRaw as QuestionType) : null;
    const difficultyRaw = clean(item.difficulty || "normal").toLowerCase();
    const difficulty = DIFFICULTY_ALIASES[difficultyRaw];
    const choices = Array.isArray(item.choices ?? item.options)
      ? (item.choices ?? item.options).map(clean)
      : undefined;
    const inferredFormat =
      typeRaw === "true_false" || item.tf != null || item.answerTrue != null
        ? "tf"
        : choices
          ? "mcq"
          : "open";
    const formatRaw = clean(item.format || inferredFormat).toLowerCase();
    const format = FORMATS.includes(formatRaw as QuestionFormat)
      ? (formatRaw as QuestionFormat)
      : null;
    const explanation = clean(item.explanation ?? item.feedback);
    const requireExplanations = options.requireExplanations !== false;

    const qErrors: string[] = [];
    if (!prompt) qErrors.push(`Question ${n}: missing question text.`);
    const promptKey = prompt
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    if (promptKey && seenPrompts.has(promptKey)) qErrors.push(`Question ${n}: duplicate question text.`);
    if (promptKey) seenPrompts.add(promptKey);
    if (!type) qErrors.push(`Question ${n}: unsupported type "${typeRaw}".`);
    if (!difficulty) qErrors.push(`Question ${n}: unsupported difficulty "${difficultyRaw}".`);
    if (!format) qErrors.push(`Question ${n}: unsupported format "${formatRaw}".`);
    if (requireExplanations && !explanation) qErrors.push(`Question ${n}: missing explanation.`);

    let correct: number[] | undefined;
    if (format === "mcq") {
      if (typeRaw === "true_false" || typeRaw === "true-false") {
        qErrors.push(`Question ${n}: true/false questions must use format "tf".`);
      }
      if (!choices || choices.length !== 4 || choices.some((c: string) => !c)) {
        qErrors.push(`Question ${n}: MCQ requires exactly four non-empty choices.`);
      }
      if (
        choices &&
        new Set(choices.map((c: string) => c.normalize("NFKC").toLowerCase())).size !== choices.length
      ) {
        qErrors.push(`Question ${n}: MCQ choices must be distinct.`);
      }
      const answer =
        item.correct ?? item.correctAnswer ?? item.answerIndex ?? item.correctIndex;
      if (Array.isArray(answer)) {
        correct = answer.map((v: unknown) =>
          typeof v === "number"
            ? v
            : typeof v === "string" && /^\d+$/.test(v.trim())
              ? Number(v.trim())
              : Number.NaN,
        );
      } else if (typeof answer === "number") {
        correct = [answer];
      } else if (typeof answer === "string") {
        const label = optionLabel(answer.trim().replace(/^گزینه\s*/u, ""));
        const letter = label.match(/^[A-D]$/);
        if (letter) correct = [letter[0].charCodeAt(0) - 65];
        else if (/^\d+$/.test(normalizeDigits(answer.trim()))) {
          correct = [Number(normalizeDigits(answer.trim()))];
        }
      }
      if (
        !correct?.length ||
        correct.length !== 1 ||
        correct.some((v) => !Number.isInteger(v) || v < 0 || v >= (choices?.length || 0))
      ) {
        qErrors.push(
          `Question ${n}: exactly one correct answer must reference a valid option index (zero-based) or A–D label.`,
        );
      }
    }

    let tf: boolean | undefined;
    if (format === "tf") {
      if (typeRaw !== "true_false" && typeRaw !== "true-false") {
        qErrors.push(`Question ${n}: format "tf" requires type "true_false".`);
      }
      const value = item.tf ?? item.answerTrue ?? item.correct ?? item.answer;
      if (typeof value === "boolean") tf = value;
      else if (typeof value === "string" && /^(true|false)$/i.test(value.trim())) {
        tf = value.trim().toLowerCase() === "true";
      } else {
        qErrors.push(
          `Question ${n}: true/false answer must be an explicit boolean or "true"/"false".`,
        );
      }
    }

    const answer = format === "open" ? clean(item.answer ?? item.modelAnswer) : undefined;
    if (format === "open" && !answer) {
      qErrors.push(`Question ${n}: open question requires a model answer.`);
    }

    const sourcePages = Array.isArray(item.sourcePages)
      ? item.sourcePages.filter((p: unknown) => typeof p === "number" && Number.isInteger(p) && p > 0)
      : [];
    if (options.allowedSourcePages?.length && sourcePages.length) {
      const illegal = sourcePages.filter((p: number) => !options.allowedSourcePages!.includes(p));
      if (illegal.length) {
        qErrors.push(
          `Question ${n}: source page(s) ${illegal.join(", ")} are outside the exported PDF selection.`,
        );
      }
    }

    if (qErrors.length) {
      errors.push(...qErrors);
      needsReview = true;
      return;
    }

    questions.push({
      id: `bridge_json_${Date.now().toString(36)}_${index}`,
      type: type!,
      format: format!,
      difficulty: difficulty!,
      prompt,
      choices: format === "mcq" ? choices : undefined,
      correct: format === "mcq" ? correct : undefined,
      tf: format === "tf" ? tf : undefined,
      answer: format === "open" ? answer : undefined,
      explanation,
      sourcePages,
      evidence: clean(item.evidence) || undefined,
      flags: [],
    });
  });

  // Partial acceptance: return valid questions even when some failed validation.
  if (!questions.length && errors.length) {
    return {
      questions: [],
      errors,
      warnings,
      needsReview: true,
      title: clean(parsed.title) || undefined,
    };
  }
  if (errors.length) {
    warnings.push(
      `${errors.length} question(s) failed validation and were skipped. ${questions.length} valid question(s) remain.`,
    );
  }
  return {
    questions,
    errors,
    warnings,
    needsReview: needsReview || errors.length > 0,
    title: clean(parsed.title) || undefined,
  };
}

/**
 * Validate / normalise an external Lesson Markdown response.
 * Preserves the full content; does not summarise or strip structure.
 * Soft structural issues become warnings, not hard failures.
 */
/**
 * Remove a ``` fence only when it wraps the whole response. A Lesson that merely
 * starts or ends with its own code block must keep that block intact.
 */
function unwrapOuterFence(text: string): string {
  const match = /^```([\w-]*)[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(text);
  if (!match) return text;
  const [, language, inner] = match;
  if (/^(markdown|md)$/i.test(language)) return inner.trim();
  // The export contract asks for a ```lesson delivery fence; never store it.
  if (/^lesson$/i.test(language) && !/^```lesson\b/im.test(inner)) return inner.trim();
  return !language && !/^```/m.test(inner) ? inner.trim() : text;
}

export function validateBridgeLesson(raw: string): BridgeLessonParseResult {
  const content = unwrapOuterFence(raw.trim());
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!content) {
    errors.push("Lesson response is empty. Copy the complete Lesson Markdown from the external AI first.");
  } else if (content.length < 20) {
    // Soft: allow short pastes (e.g. test snippets) but warn so the user knows.
    warnings.push(
      "Lesson content is very short. It will still be imported; paste the full response for best results.",
    );
  }
  if (content.length > 1_500_000) errors.push("Lesson response exceeds the 1.5 MB import limit.");
  if (content && !/^\s*#{1,6}\s+\S/m.test(content)) {
    // Soft: still allow import so long content with other structure can land.
    warnings.push(
      "No Markdown heading was found. The Lesson will still be imported as Markdown; consider adding a top-level heading.",
    );
  }
  return { content, errors, warnings };
}

export function bridgeQuizDifficultySummary(
  questions: QuizQuestion[],
): Record<Difficulty, number> {
  return DIFFICULTIES.reduce(
    (out, difficulty) => ({
      ...out,
      [difficulty]: questions.filter((q) => q.difficulty === difficulty).length,
    }),
    { easy: 0, normal: 0, hard: 0, very_hard: 0, expert: 0 } as Record<Difficulty, number>,
  );
}
