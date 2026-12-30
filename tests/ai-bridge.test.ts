import test from "node:test";
import assert from "node:assert/strict";
import { parseBridgeQuiz, validateBridgeLesson } from "../src/ai/bridge";
import { resolveBridgeImportTarget } from "../src/ai/bridgeTarget";

test("AI Bridge imports valid native MCQ JSON with zero-based answer mapping", () => {
  const parsed = parseBridgeQuiz(JSON.stringify({ title: "Cell Biology", questions: [{
    prompt: "Which organelle produces most ATP?", type: "multiple_choice", format: "mcq", difficulty: "hard",
    choices: ["Nucleus", "Mitochondrion", "Ribosome", "Golgi apparatus"], correct: [1], explanation: "Mitochondria generate most cellular ATP.",
  }] }));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.questions.length, 1);
  assert.deepEqual(parsed.questions[0].correct, [1]);
  assert.equal(parsed.title, "Cell Biology");
  assert.equal(parsed.needsReview, false);
});

test("AI Bridge refuses ambiguous or out-of-range Quiz answers (partial: no valid questions)", () => {
  const parsed = parseBridgeQuiz(JSON.stringify({ questions: [{
    prompt: "Choose one", type: "multiple_choice", format: "mcq", difficulty: "normal",
    choices: ["A", "B", "C", "D"], correctIndex: 4, explanation: "Explanation",
  }] }));
  assert.equal(parsed.questions.length, 0);
  assert.match(parsed.errors.join(" "), /valid option index/);
  assert.equal(parsed.needsReview, true);
});

test("AI Bridge Lesson validation preserves Markdown; heading absence is a warning not a hard error", () => {
  const valid = validateBridgeLesson("# Lesson\n\nA **formatted** explanation.");
  assert.deepEqual(valid.errors, []);
  assert.match(valid.content, /\*\*formatted\*\*/);

  const soft = validateBridgeLesson("A long enough paragraph without a heading that still carries educational content for the learner.");
  assert.deepEqual(soft.errors, []);
  assert.ok(soft.warnings.length >= 1);
  assert.match(soft.warnings.join(" "), /heading/i);

  const empty = validateBridgeLesson("short");
  assert.ok(empty.errors.length);
});

test("AI Bridge parses supported numbered Markdown MCQs without guessing answers", () => {
  const parsed = parseBridgeQuiz(`# Sample Quiz\n\n1. Which is correct?\nA) First option\nB) Second option\nC) Third option\nD) Fourth option\nCorrect answer: B\nExplanation: The second option is supported by the source.\n`);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.questions[0].correct, [1]);
  assert.equal(parsed.questions[0].format, "mcq");
});

test("AI Bridge maps MARGYN native true/false answerTrue values", () => {
  const parsed = parseBridgeQuiz(JSON.stringify({ questions: [{ type: "true_false", format: "tf", difficulty: "normal", question: "The claim is true.", answerTrue: true, explanation: "The source confirms it." }] }));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.questions[0].tf, true);
});

test("AI Bridge accepts Persian answer labels and parenthesized options", () => {
  const parsed = parseBridgeQuiz(`# آزمون\n\n1. کدام گزینه درست است؟\n(A) گزینه اول\n(B) گزینه دوم\n(C) گزینه سوم\n(D) گزینه چهارم\nپاسخ: ب\nتوضیح: گزینه دوم درست است.\n`);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.questions[0].correct, [1]);
});

test("AI Bridge honors disabled explanations for Markdown Quiz imports", () => {
  const parsed = parseBridgeQuiz(`# Quiz\n\n1. Which option is correct?\nA) First\nB) Second\nC) Third\nD) Fourth\nAnswer: D\n`, { requireExplanations: false });
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.questions[0].correct, [3]);
  assert.equal(parsed.questions[0].explanation, "");
});

test("AI Bridge accepts Persian option labels and Persian correct-answer labels", () => {
  const parsed = parseBridgeQuiz(`# آزمون

۱. کدام گزینه درست است؟
الف) گزینه اول
ب) گزینه دوم
ج) گزینه سوم
د) گزینه چهارم
پاسخ صحیح: گزینه ج
توضیح: گزینه سوم بر اساس متن درست است.
`);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.questions[0].correct, [2]);
});

test("AI Bridge accepts Persian numerals in numbered Markdown questions", () => {
  const parsed = parseBridgeQuiz(`# آزمون

۲. کدام گزینه؟
A) اول
B) دوم
C) سوم
D) چهارم
پاسخ: D
توضیح: توضیح پاسخ.
`);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.questions.length, 1);
  assert.deepEqual(parsed.questions[0].correct, [3]);
});

test("AI Bridge rejects a true/false payload incorrectly labelled as MCQ", () => {
  const parsed = parseBridgeQuiz(JSON.stringify({ questions: [{ type: "true_false", format: "mcq", difficulty: "normal", question: "Claim", choices: ["True", "False", "Maybe", "Unknown"], correctIndex: 0, explanation: "Reason" }] }));
  assert.equal(parsed.questions.length, 0);
  assert.match(parsed.errors.join(" "), /must use format "tf"/);
});

test("AI Bridge rejects Quiz source-page references outside the exported selection", () => {
  const parsed = parseBridgeQuiz(JSON.stringify({ questions: [{ prompt: "Question", type: "multiple_choice", format: "mcq", difficulty: "normal", choices: ["A", "B", "C", "D"], correctIndex: 1, explanation: "Reason", sourcePages: [9] }] }), { allowedSourcePages: [2, 3] });
  assert.equal(parsed.questions.length, 0);
  assert.match(parsed.errors.join(" "), /outside the exported PDF selection/);
});

test("AI Bridge partial acceptance keeps valid questions when siblings fail", () => {
  const parsed = parseBridgeQuiz(JSON.stringify({
    questions: [
      {
        prompt: "Good question", type: "multiple_choice", format: "mcq", difficulty: "normal",
        choices: ["A", "B", "C", "D"], correctIndex: 2, explanation: "Because C is right.",
      },
      {
        prompt: "Broken question", type: "multiple_choice", format: "mcq", difficulty: "normal",
        choices: ["A", "B", "C", "D"], correctIndex: 99, explanation: "Bad index.",
      },
    ],
  }));
  assert.equal(parsed.questions.length, 1);
  assert.equal(parsed.questions[0].prompt, "Good question");
  assert.ok(parsed.errors.length >= 1);
  assert.equal(parsed.needsReview, true);
  assert.ok(parsed.warnings.some((w) => /skipped|review/i.test(w)));
});

test("AI Bridge Markdown supports numeric option labels 1–4", () => {
  const parsed = parseBridgeQuiz(`# Quiz

1. Pick one
1) Alpha
2) Beta
3) Gamma
4) Delta
Answer: 3
Explanation: Gamma is correct.
`);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.questions.length, 1);
  assert.deepEqual(parsed.questions[0].correct, [2]);
});

test("AI Bridge never invents a correct answer when the label is missing", () => {
  const parsed = parseBridgeQuiz(`# Quiz

1. What is 2+2?
A) 3
B) 4
C) 5
D) 6
Explanation: Four is correct but the answer label was omitted on purpose.
`);
  assert.equal(parsed.questions.length, 0);
  assert.match(parsed.errors.join(" "), /missing or invalid explicit correct-answer/i);
});

test("External import engine has no provider dependency symbols in public API surface", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const src = fs.readFileSync(path.join(__dirname, "../src/ai/bridge.ts"), "utf8");
  assert.doesNotMatch(src, /from\s+["']\.\/client["']/);
  assert.doesNotMatch(src, /from\s+["']\.\/services["']/);
  assert.doesNotMatch(src, /electronAPI|aiGenerate|generateWithFallback|listModels|testProvider/);
  assert.match(src, /provider-independent|fully local/i);
});


test("external import and Lesson deletion UI allow repeat imports and one-step confirmation", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const bridgeUi = fs.readFileSync(path.join(__dirname, "../src/components/ai/AiBridgeController.tsx"), "utf8");
  const lessonUi = fs.readFileSync(path.join(__dirname, "../src/components/ai/LessonWorkspace.tsx"), "utf8");

  assert.doesNotMatch(bridgeUi, /This exact Lesson is already imported|This exact Quiz is already imported/);
  assert.doesNotMatch(bridgeUi, /getLatestResultForPage\(targetFilePath, page, "(?:lesson|quiz)"\)/);
  assert.match(bridgeUi, /externalImport: true/);
  assert.match(bridgeUi, /External imports are always durable/);

  assert.doesNotMatch(lessonUi, /DELETE 1 LESSON|deleteLessonPhrase/);
  assert.match(lessonUi, /title="Delete this lesson\?"/);
  assert.match(lessonUi, /Are you sure you want to permanently delete this lesson/);
});

test("Lesson import never strips a code block that belongs to the Lesson", () => {
  const endsWithCode = "# Title\n\nExample:\n\n```js\nconst a = 1;\n```";
  assert.equal(validateBridgeLesson(endsWithCode).content, endsWithCode);
  const twoBlocks = "```js\na\n```\n\ntext\n\n```js\nb\n```";
  assert.equal(validateBridgeLesson(twoBlocks).content, twoBlocks);
  assert.equal(validateBridgeLesson("```markdown\n# T\n\n```js\nx\n```\n```").content, "# T\n\n```js\nx\n```");
  assert.equal(validateBridgeLesson("```\n# عنوان درس\n```").content, "# عنوان درس");
});


test("AI Bridge import always targets the reader page instead of a stale exported page", () => {
  assert.deepEqual(resolveBridgeImportTarget(77, [1]), {
    page: 77, pages: [77], keepExportPageScope: false,
  });
  assert.deepEqual(resolveBridgeImportTarget(77, [76, 77, 78]), {
    page: 77, pages: [76, 77, 78], keepExportPageScope: true,
  });
  // An unknown page must refuse the import, never fall back to page 1.
  assert.throws(() => resolveBridgeImportTarget(0, [1]), /not available/);
  assert.throws(() => resolveBridgeImportTarget(undefined, [1]), /not available/);
});
