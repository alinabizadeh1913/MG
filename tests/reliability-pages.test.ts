import test from "node:test";
import assert from "node:assert/strict";
import { resolveAudioExportPages } from "../src/ai/bridgeTarget";
import { validateBridgeLesson } from "../src/ai/bridge";
import { inkPageFor } from "../src/lib/inkPage";

test("audio export follows the page on screen, not a stale Lesson snapshot", () => {
  assert.deepEqual(resolveAudioExportPages({ mode: "current", resolvedPages: [1] }, 77, 100), [77]);
  assert.deepEqual(resolveAudioExportPages(null, 77, 100), [77]);
  assert.deepEqual(resolveAudioExportPages({ mode: "range", rangeMode: "relative", relativeStartOffset: -1, relativeEndOffset: 1, resolvedPages: [1, 2] }, 77, 100), [76, 77, 78]);
  assert.deepEqual(resolveAudioExportPages({ mode: "range", rangeMode: "absolute", resolvedPages: [5, 4] }, 77, 100), [4, 5]);
  assert.throws(() => resolveAudioExportPages({ mode: "text" }, 77, 100), /PDF pages/);
});

test("the lesson delivery fence is removed, inner code blocks are kept", () => {
  const body = "# Title\n\n```js\nconst a = 1;\n```\n\nDone.";
  assert.equal(validateBridgeLesson("```lesson\n" + body + "\n```").content, body);
  const two = "```lesson\n# A\n```\n\n```lesson\n# B\n```";
  assert.equal(validateBridgeLesson(two).content, two);
});

test("Infinite Canvas ink is page 1 whatever page number the session holds", () => {
  assert.equal(inkPageFor({ isInfinite: true }, 77), 1);
  assert.equal(inkPageFor({ isInfinite: false }, 77), 77);
});
