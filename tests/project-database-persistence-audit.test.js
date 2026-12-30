"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Core and AI global databases are physically separate in Electron and separately namespaced in browser Dev", () => {
  const core = read("electron/coreDbStore.js");
  const ai = read("electron/ai/aidb.js");
  const browser = read("src/lib/browserDatabaseStore.ts");
  const coreAdapter = read("src/db/index.ts");
  const aiAdapter = read("src/db/aiDb.ts");
  assert.match(core, /path\.join\(userDataDir, "margyn\.db"\)/);
  assert.match(ai, /path\.join\(userDataDir, "margyn_ai\.db"\)/);
  assert.match(core, /writeAtomic/);
  assert.match(ai, /atomicWrite/);
  assert.match(browser, /const DB_NAME = "margyn-dev-database-storage"/);
  assert.match(browser, /primary: `\$\{name\}:primary`, backup: `\$\{name\}:backup`/);
  assert.match(coreAdapter, /loadBrowserSqlite\("core"\)/);
  assert.match(coreAdapter, /saveBrowserSqlite\("core", data\)/);
  assert.match(aiAdapter, /loadBrowserSqlite\("ai"\)/);
  assert.match(aiAdapter, /saveBrowserSqlite\("ai", bytes\)/);
});

test("Core project rows are document-scoped and project exports flush both databases before reading data", () => {
  const schema = read("src/db/schema.ts");
  const db = read("src/db/index.ts");
  const app = read("src/components/main/AppContent.tsx");
  assert.match(schema, /sessions = sqliteTable[\s\S]*?filePath: text\("file_path"\)/);
  assert.match(schema, /drawings = sqliteTable[\s\S]*?filePath: text\("file_path"\)/);
  assert.match(schema, /notes = sqliteTable[\s\S]*?filePath: text\("file_path"\)\.notNull\(\)/);
  assert.match(db, /eq\(drawings\.filePath, filePath\)/);
  assert.match(db, /eq\(notes\.filePath, filePath\)/);
  assert.match(app, /await flushPendingInk\(\);[\s\S]*?await saveDb\(true\);[\s\S]*?await flushAiDb\(\);/);
  assert.match(app, /sessions\)\.where\(eq\(sessions\.filePath, activeFilePath\)\)/);
  assert.match(app, /drawings\)\.where\(eq\(drawings\.filePath, activeFilePath\)\)/);
  assert.match(app, /notes\)\.where\(eq\(notes\.filePath, activeFilePath\)\)/);
  assert.match(app, /lastPage: Number\.isSafeInteger\(currentPage\)/);
  assert.match(app, /scale: Number\.isFinite\(activeScale\)/);
  assert.match(app, /canvasBg: activeCanvasBg/);
});

test("AI results and free chats are isolated by document path and project workspace", () => {
  const ai = read("src/db/ai.ts");
  const db = read("src/db/aiDb.ts");
  assert.match(ai, /if \(opt\.filePath\) \{ where\.push\("r\.file_path = \?"\)/);
  assert.match(ai, /return `project:\$\{raw\.replace\(\/\\\\\/g, "\/"\)\.toLowerCase\(\)\}`/);
  assert.match(ai, /c\.kind = 'chat' AND c\.workspace = \?/);
  assert.match(ai, /ai_project_import_map/);
  assert.match(ai, /function projectImportId/);
  assert.match(ai, /getAllMessagesForExport\(id\)/);
  assert.match(db, /version: 5, up: \(db\) =>/);
  assert.match(db, /PRIMARY KEY \(entity_kind, source_id, target_file_path\)/);
});

test("Backup, restore and reset lifecycle include both databases and page-audio data", () => {
  const backup = read("electron/backup.js");
  const lifecycle = read("electron/dataLifecycle.js");
  assert.match(backup, /"margyn\.db"/);
  assert.match(backup, /"margyn_ai\.db"/);
  assert.match(backup, /"project-audio"/);
  assert.match(lifecycle, /"margyn\.db"/);
  assert.match(lifecycle, /"margyn_ai\.db"/);
  assert.match(lifecycle, /"project-audio"/);
});
