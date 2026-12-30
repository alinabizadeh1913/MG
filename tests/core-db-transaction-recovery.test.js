"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (relative) => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");

test("transaction rollback is best-effort and does not obscure the original database error", () => {
  const source = read("src/db/index.ts");
  assert.match(source, /transactionAlreadyClosed\s*=\s*\/no transaction is active\|cannot rollback\.\*transaction\/i/);
  assert.match(source, /if\s*\(!transactionAlreadyClosed\)\s*\{\s*console\.error\(/);
  assert.match(source, /throw err;\s*\n\s*\}\s*\n\s*\} finally/);
});

test("settings are saved in one atomic multi-row UPSERT without opening a manual transaction", () => {
  const source = read("src/db/index.ts");
  const start = source.indexOf("export async function setSettings(");
  const end = source.indexOf("/** Single-key convenience wrapper", start);
  assert.ok(start >= 0 && end > start, "batch settings writer exists");
  const writer = source.slice(start, end);
  assert.match(writer, /INSERT INTO settings \(key, value\) VALUES \$\{tuples\} ON CONFLICT\(key\) DO UPDATE/);
  assert.match(writer, /entries\.flatMap\(\(\[key, value\]\) => \[key, value\]\)/);
  assert.match(writer, /await saveDb\(true\)/);
  assert.doesNotMatch(writer, /runInTransaction|BEGIN|COMMIT|ROLLBACK/);
  assert.match(source, /export async function setSetting\(key: string, value: string\)[\s\S]*?await setSettings\(\{ \[key\]: value \}\)/);
});

test("open tabs and active tab are persisted together with one batched settings write", () => {
  const source = read("src/components/main/AppContent.tsx");
  assert.match(source, /await setSettings\(\{\s*openTabsState: JSON\.stringify\(tabsData\),\s*activeTabId: activeTabId \|\| "",\s*\}\)/);
  assert.doesNotMatch(source, /await setSetting\("openTabsState"[\s\S]{0,180}await setSetting\("activeTabId"/);
  assert.match(source, /Failed to persist open tab state/);
});

test("AI Assistant tabs share the full available width in equal responsive columns", () => {
  const source = read("src/components/ai/AiPanel.tsx");
  assert.match(source, /className="grid w-full items-stretch/);
  assert.match(source, /gridTemplateColumns: `repeat\(\$\{tabs\.length\}, minmax\(0, 1fr\)\)`/);
  assert.match(source, /columnGap: tabDensity === "full" \? 7 : 4/);
  for (const tab of ["lesson", "quiz", "library", "external", "settings"]) {
    assert.match(source, new RegExp(`id: \\"${tab}\\"`));
  }
});
