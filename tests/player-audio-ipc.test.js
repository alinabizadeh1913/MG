"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { registerAiIpc } = require("../electron/ai/ipc");

function createHarness(userDataDir) {
  const handlers = new Map();
  const sender = { isDestroyed: () => false, send() {} };
  const ipcMain = { handle: (name, handler) => handlers.set(name, handler), on() {} };
  const app = { getPath: (name) => {
    assert.equal(name, "userData");
    return userDataDir;
  }, on() {} };
  const engine = { stats: () => ({}), invalidateModelHealth() {} };
  const keystore = { canEncrypt: () => true, status: () => ({}), clearMemory() {} };
  const guard = { registry: { providers: {} }, snapshot: () => ({}), setMode() {}, setAttested() {}, setDailyTarget() {}, accessOf: () => ({}) };
  const aidb = { load: () => ({ bytes: null }), save: () => 0, info: () => ({}), backupNow: () => "", latestBackup: () => null, remove() {} };
  const cloudStorage = { capabilities: () => ({}), scan: async () => ({}), deleteCategory: async () => ({}) };
  registerAiIpc({ ipcMain, app, safeStorage: {}, getWindow: () => ({ isDestroyed: () => false, webContents: sender }), engineOverride: engine, keystoreOverride: keystore, guardOverride: guard, aidbOverride: aidb, cloudStorageOverride: cloudStorage });
  return { handlers, sender };
}

test("dedicated Player audio IPC saves a ZIP without relying on the generic package-type allow-list", async (t) => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "margyn-player-audio-ipc-"));
  t.after(() => fs.rm(userDataDir, { recursive: true, force: true }));
  const { handlers, sender } = createHarness(userDataDir);
  const handler = handlers.get("ai:bridge-save-player-audio-package");
  assert.equal(typeof handler, "function", "the dedicated main-process channel must be registered");

  const result = await handler({ sender }, {
    files: [
      { name: "README_FIRST.md", content: "MARGYN Player audio lesson" },
      { name: "SOURCE_CONTENT/extracted_text.md", content: "Test page content" },
      { name: "SOURCE_CONTENT/images/page-0001.jpg", content: "/9j/4AAQSkZJRg==", encoding: "base64" },
    ],
  });

  assert.equal(result.ok, true, result.error?.message);
  assert.equal(result.data.kind, "player-audio");
  const zipPath = path.join(userDataDir, "ai-bridge", "player-audio.zip");
  const bytes = await fs.readFile(zipPath);
  assert.equal(bytes.readUInt32LE(0), 0x04034b50, "saved file must be a ZIP local header");
  assert.equal(result.data.bytes, bytes.length);
});

test("dedicated Player audio IPC rejects untrusted renderer callers", async (t) => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "margyn-player-audio-ipc-untrusted-"));
  t.after(() => fs.rm(userDataDir, { recursive: true, force: true }));
  const { handlers } = createHarness(userDataDir);
  const result = await handlers.get("ai:bridge-save-player-audio-package")({ sender: {} }, { files: [{ name: "lesson.md", content: "test" }] });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "forbidden");
});
