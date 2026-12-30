"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const backup = require("../electron/backup");
const { createExternalAiBrowser } = require("../electron/externalAiBrowser");

function harness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "margyn-guard-"));
  const cleared = [];
  const sessions = new Map();
  const views = [];
  const session = { fromPartition(name) {
    if (!sessions.has(name)) sessions.set(name, {
      setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, flushStorageData() {},
      cookies: { get: async () => [], flushStore: async () => {} },
      clearStorageData: async () => cleared.push(name), clearCache: async () => {},
    });
    return sessions.get(name);
  } };
  class WebContentsView {
    constructor() {
      this.webContents = { on() {}, setWindowOpenHandler() {}, loadURL: async () => {}, isDestroyed: () => false, close() {} };
      views.push(this);
    }
    setBackgroundColor() {} setVisible() {} setBounds() {}
  }
  const win = { isDestroyed: () => false, contentView: { addChildView() {}, removeChildView() {} }, webContents: { isDestroyed: () => false, send() {} } };
  const browser = createExternalAiBrowser({ app: { getPath: () => root }, WebContentsView, session, fs, path, crypto, getMainWindow: () => win });
  return { root, browser, cleared, views };
}
const gate = () => { let open; const promise = new Promise((r) => { open = r; }); return { open, promise }; };

test("backups require a passphrase", () => {
  for (const bad of [undefined, "", "short"]) assert.throws(() => backup.assertBackupPassphrase(bad), /passphrase/);
  backup.assertBackupPassphrase("long enough");
});

test("page opens wait for a running backup, and a closed pending tab stays closed", async () => {
  const { browser, views } = harness();
  const { id } = browser.createAccount({ name: "A" });
  const hold = gate();
  const running = browser.withBackupLock(() => hold.promise);
  const kept = browser.openTab({ tabId: "tab-kept-1", providerId: "chatgpt", accountId: id });
  const dropped = browser.openTab({ tabId: "tab-gone-1", providerId: "claude", accountId: id });
  browser.closeTab("tab-gone-1");
  assert.equal(views.length, 0);
  hold.open();
  await running;
  assert.equal((await kept).ok, true);
  assert.equal((await dropped).ok, false);
  assert.equal(views.length, 1);
});

test("destructive operations are refused during a backup", async () => {
  const { browser, cleared } = harness();
  const { id } = browser.createAccount({ name: "A" });
  await browser.withBackupLock(async () => {
    await assert.rejects(browser.clearAccountStorage(id), /backup/);
    await assert.rejects(browser.deleteAccount(id), /backup/);
    await assert.rejects(browser.resetAllAccounts(), /backup/);
  });
  assert.equal(cleared.length, 0);
});

test("clear all storage keeps accounts and clears each partition", async () => {
  const { browser, cleared } = harness();
  const ids = ["A", "B"].map((name) => browser.createAccount({ name }).id);
  assert.deepEqual(await browser.clearAllAccountStorage(), { ok: true, clearedAccounts: 2, failed: [] });
  assert.deepEqual(cleared.sort(), ids.map((id) => `persist:margyn-external-ai-${id}`).sort());
  assert.equal(browser.listAccounts().length, 2);
});

test("storage status counts files even when there are no cookies", async () => {
  const { root, browser } = harness();
  const { id } = browser.createAccount({ name: "A" });
  const dir = path.join(root, "Partitions", `margyn-external-ai-${id}`, "Local Storage");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "data"), "x".repeat(100));
  const status = await browser.accountStorageStatus(id);
  assert.equal(status.hasData, true);
  assert.equal(status.bytes, 100);
});

test("the version the assistant reports matches package.json", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/components/chat/ChatWorkspace.tsx"), "utf8");
  assert.ok(source.includes(`Current version: ${require("../package.json").version}.`));
});
