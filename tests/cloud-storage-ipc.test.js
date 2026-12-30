"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { registerAiIpc } = require("../electron/ai/ipc");

function harness() {
  const handlers = new Map();
  const sender = {};
  const calls = [];
  const service = {
    capabilities(providerId) { calls.push(["capabilities", providerId]); return { providerId, supported: true, categories: [{ id: "files" }] }; },
    async scan(providerId, model) { calls.push(["scan", providerId, model]); return { providerId, model, complete: true, accounts: [] }; },
    async deleteCategory(providerId, model, category, confirmation, expectedItems) {
      calls.push(["delete", providerId, model, category, confirmation, expectedItems]);
      return { deleted: 1, failed: 0, total: 1 };
    },
  };
  const keystore = {
    canEncrypt: () => true,
    status: () => ({ configured: true }),
    getCredentialPool: () => [],
    clearMemory: () => {},
    listApiKeys: () => [],
  };
  const guard = { registry: { providers: {} }, snapshot: () => ({}), setMode() {}, setAttested() {}, setDailyTarget() {}, accessOf: () => ({}) };
  const aidb = { load: () => ({ bytes: null, recovered: "none" }), save: () => 0, info: () => ({}), backupNow: () => "", latestBackup: () => null, remove() {} };
  const engine = { stats: () => ({}), invalidateModelHealth() {} };
  const app = { getPath: () => ".", on() {} };
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), on() {} };
  const getWindow = () => ({ isDestroyed: () => false, webContents: sender });
  registerAiIpc({ ipcMain, app, safeStorage: {}, getWindow, shell: { openExternal: async () => {} }, engineOverride: engine, keystoreOverride: keystore, guardOverride: guard, aidbOverride: aidb, cloudStorageOverride: service });
  return { handlers, sender, calls };
}

test("cloud storage IPC routes only accept the trusted renderer and keep credentials in main", async () => {
  const h = harness();
  const trusted = { sender: h.sender };
  const caps = await h.handlers.get("ai:cloud-storage-capabilities")(trusted, { providerId: "openai" });
  assert.equal(caps.ok, true);
  assert.equal(caps.data.supported, true);

  const scan = await h.handlers.get("ai:cloud-storage-scan")(trusted, { providerId: "openai", model: "gpt-test" });
  assert.equal(scan.ok, true);
  assert.deepEqual(h.calls[1], ["scan", "openai", "gpt-test"]);

  const result = await h.handlers.get("ai:cloud-storage-delete")(trusted, {
    providerId: "openai", model: "gpt-test", category: "files", confirmation: "DELETE CLOUD FILES", expectedItems: [{ keyId: "key-1", id: "file-1" }],
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.deleted, 1);
  assert.equal(JSON.stringify(caps).includes("secret"), false);
});

test("cloud storage IPC rejects untrusted callers and malformed route identifiers", async () => {
  const h = harness();
  const untrusted = await h.handlers.get("ai:cloud-storage-scan")({ sender: {} }, { providerId: "openai", model: "gpt-test" });
  assert.equal(untrusted.ok, false);
  assert.equal(untrusted.error.code, "forbidden");

  const invalid = await h.handlers.get("ai:cloud-storage-scan")({ sender: h.sender }, { providerId: "openai", model: "<invalid>" });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, "bad_request");
  assert.equal(h.calls.some((call) => call[0] === "scan"), false);
});

test("AI data cleanup confirmation uses the shared AI modal portal", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(path.join(__dirname, "../src/components/ai/AIDataManagement.tsx"), "utf8");
  assert.match(source, /import \{ AiModalLayer,[^}]*\} from "\.\/ui"/);
  assert.match(source, /<AiModalLayer onClose=/);
  const aiUi = fs.readFileSync(path.join(__dirname, "../src/components/ai/ui.tsx"), "utf8");
  assert.match(aiUi, /export function AiModalLayer/);
  assert.match(aiUi, /createPortal\(node, host\)/);
  assert.match(aiUi, /return <ModalPortal>\{node\}<\/ModalPortal>/);
  assert.match(source, /aria-modal="true"/);
  assert.match(source, /DELETE LOCAL MEMORY/);
  assert.match(source, /CLEAR LOCAL CONTEXT/);
  assert.match(source, /DELETE LOCAL LIBRARY/);
  assert.match(source, /DELETE DOCUMENT LIBRARY/);
  assert.match(source, /CLEAR ACTIVE PDF CACHE/);
  assert.match(source, /DELETE LOCAL TEMPLATES/);
  assert.match(source, /CLEAR LOCAL USAGE/);
  assert.match(source, /routeKeyRef\.current !== requestedRoute/);
  const cloudService = fs.readFileSync(path.join(__dirname, "../electron/ai/cloudStorage.js"), "utf8");
  assert.match(cloudService, /confirm: "DELETE CLOUD FILES"/);
});
