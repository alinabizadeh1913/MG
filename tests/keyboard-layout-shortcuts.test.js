"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("the renderer normalizer prefers physical letter codes over localized key text", () => {
  const keys = read("src/lib/keys.ts");
  const physical = keys.indexOf('/^Key([A-Z])$/.exec(code)');
  const localized = keys.indexOf('if (key.length > 1 && !IGNORED_KEYS.has(key))');
  assert.ok(physical >= 0 && localized > physical, "physical KeyX normalization must run before localized key text");
  assert.match(keys, /!!\(e\.ctrlKey \|\| e\.metaKey\)/);
  assert.match(keys, /!!e\.shiftKey/);
  assert.match(keys, /key\.toLowerCase\(\) === "delete"/);
  assert.match(keys, /BracketLeft: "bracketleft"/);
  assert.match(keys, /IntlYen: "intlyen"/);
  assert.match(keys, /NumpadMultiply: "multiply"/);
});

test("all application shortcuts use the same normalized DOM and Electron fallback paths", () => {
  const provider = read("src/providers/ShortcutProvider.tsx");
  const recorder = read("src/components/ShortcutInput.tsx");
  const main = read("electron/main.js");
  assert.match(provider, /const pressedString = comboFromEvent\(e\)/);
  assert.match(provider, /const combo = comboFromEvent\(k\)/);
  assert.match(recorder, /commit\(comboFromEvent\(e\)\)/);
  assert.match(main, /code: input\.code/);
  assert.match(main, /ctrlKey: !!input\.control/);
  assert.match(main, /shiftKey: !!input\.shift/);
});
