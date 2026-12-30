"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = (() => {
  try { return require("typescript"); }
  catch {
    // The test runner normally resolves the project's locked TypeScript devDependency.
    // This global fallback keeps the source-only verification usable in lean CI images.
    try { return require("/opt/nvm/versions/node/v22.16.0/lib/node_modules/typescript"); }
    catch { throw new Error("TypeScript is required to exercise the page-selection helper."); }
  }
})();
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const source = read("src/ai/relativePageSelection.ts");
const js = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
const moduleBox = { exports: {} };
vm.runInNewContext(js, { module: moduleBox, exports: moduleBox.exports, Number, Math, Array });
const { resolveRelativePageSelection } = moduleBox.exports;

test("relative page selection resolves offsets around the Reader page", () => {
  assert.deepEqual(resolveRelativePageSelection(12, 100, -2, 3).pages, [10, 11, 12, 13, 14, 15]);
});

test("relative page selection clamps to first and last document pages", () => {
  assert.deepEqual(resolveRelativePageSelection(2, 40, -5, 1).pages, [1, 2, 3]);
  assert.deepEqual(resolveRelativePageSelection(39, 40, -1, 5).pages, [38, 39, 40]);
});

test("relative page selection rejects invalid ranges and oversized requests", () => {
  assert.match(resolveRelativePageSelection(10, 100, 2, -2).error, /start offset/);
  assert.match(resolveRelativePageSelection(10, 100, -401, 1).error, /whole numbers/);
  assert.match(resolveRelativePageSelection(10, 0, -400, 400).error, /up to 400/);
  assert.match(resolveRelativePageSelection(1, 40, -4, -2).error, /does not include/);
});

test("Lesson and Quiz share the relative-aware SourcePicker and validate pages through the same resolver", () => {
  const panel = read("src/components/ai/AiPanel.tsx");
  const picker = read("src/components/ai/SourcePicker.tsx");
  const lesson = read("src/components/ai/LessonWorkspace.tsx");
  const quiz = read("src/components/ai/QuizWorkspace.tsx");
  const bridge = read("src/components/ai/AiBridgeController.tsx");
  assert.match(panel, /resolveRelativePageSelection\(currentPage, totalPages, startOffset, endOffset\)/);
  assert.match(picker, /Relative to this page/);
  assert.match(picker, /relativeStartOffset/);
  assert.match(picker, /relativeEndOffset/);
  assert.match(lesson, /<SourcePicker \/>/);
  assert.match(quiz, /<SourcePicker \/>/);
  assert.match(bridge, /const sourceSelection = ai\.resolvePages\(\)/);
});
