"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("production CSP permits sql.js WebAssembly without enabling general unsafe-eval", () => {
  const layout = fs.readFileSync(path.join(__dirname, "../src/app/layout.tsx"), "utf8");
  const policies = [...layout.matchAll(/"([^"\n]*script-src[^"\n]*)"/g)].map((m) => m[1]);
  const production = policies.at(-1);
  assert.ok(production, "production CSP should be present");
  assert.match(production, /script-src[^;]*'wasm-unsafe-eval'/);
  assert.doesNotMatch(production, /(?:^|\s)'unsafe-eval'(?:\s|;|$)/, "production must not allow general JavaScript eval");
});
