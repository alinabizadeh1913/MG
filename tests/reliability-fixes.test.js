"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { writeBridgeZipFile, verifyBridgeZipFile } = require("../electron/ai/artifacts");
const { createWindowsFileClipboardWriter } = require("../electron/ai/windowsClipboard");
const { registerAiIpc } = require("../electron/ai/ipc");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "margyn-rel-"));
const sample = () => [
  { name: "README_FIRST.md", content: "# سلام\nhello" },
  { name: "SOURCE_CONTENT/images/page-0077.jpg", content: Buffer.alloc(700_000, 7).toString("base64"), encoding: "base64" },
];

test("a written package verifies, and damaged or truncated packages are rejected", async () => {
  const dir = tmp();
  const file = path.join(dir, "a.zip");
  const info = await writeBridgeZipFile(sample(), file);
  await verifyBridgeZipFile(file, info.written);
  const bytes = fs.readFileSync(file);
  bytes[400_000] ^= 0xff;
  fs.writeFileSync(file, bytes);
  await assert.rejects(verifyBridgeZipFile(file, info.written), /content differs/);
  fs.writeFileSync(file, bytes.subarray(0, bytes.length - 9));
  await assert.rejects(verifyBridgeZipFile(file, info.written), /failed verification/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// The clipboard writer cannot run off Windows, so this drives the real failure path.
test("unconfirmed clipboard opens the folder, keeps the ZIP, then falls back to selecting it", { skip: process.platform === "win32" }, async () => {
  for (const openFails of [false, true]) {
    const dir = tmp();
    const handlers = new Map();
    const calls = [];
    const contents = {};
    const caller = { sender: contents };
    registerAiIpc({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: () => {} },
      app: { getPath: () => dir, on: () => {} },
      safeStorage: { isEncryptionAvailable: () => false },
      getWindow: () => ({ isDestroyed: () => false, webContents: contents }),
      net: {}, dialog: {}, clipboard: {},
      shell: {
        openPath: async (target) => { calls.push(["open", target]); return openFails ? "nope" : ""; },
        showItemInFolder: (target) => calls.push(["select", target]),
      },
    });
    const save = handlers.get("ai:bridge-save-package");
    // Two concurrent exports of the same kind must both finish with a valid file.
    const results = await Promise.all([save(caller, { files: sample(), kind: "lesson" }), save(caller, { files: sample(), kind: "lesson" })]);
    for (const result of results) {
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.data.clipboardCopied, false);
      assert.equal(result.data.revealed, true);
    }
    const folder = path.join(dir, "ai-bridge");
    assert.deepEqual(fs.readdirSync(folder), ["lesson.zip"]);
    assert.deepEqual(calls[0], ["open", folder]);
    if (openFails) assert.deepEqual(calls[1], ["select", path.join(folder, "lesson.zip")]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the one-shot clipboard fallback is sent to PowerShell as separate lines", async () => {
  const dir = tmp();
  const file = path.join(dir, "x.zip");
  fs.writeFileSync(file, "x");
  const scripts = [];
  const writer = createWindowsFileClipboardWriter({
    platform: "win32",
    startupTimeoutMs: 20,
    spawnImpl: (_exe, args, options) => {
      const child = new EventEmitter();
      child.kill = () => {};
      if (options.stdio === "ignore") {
        scripts.push(Buffer.from(args[args.length - 1], "base64").toString("utf16le"));
        process.nextTick(() => child.emit("exit", 0));
      } else {
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        process.nextTick(() => child.emit("error", new Error("worker unavailable")));
      }
      return child;
    },
  });
  assert.equal(await writer.copyFileReferenceToClipboard(file), true);
  assert.ok(scripts[0].split("\n").length > 20);
  assert.ok(!scripts[0].includes("`n"));
  writer.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("an image close to the 12 MB per-file limit is packaged without a stack overflow", async () => {
  const dir = tmp();
  const file = path.join(dir, "big.zip");
  const info = await writeBridgeZipFile([{ name: "p.jpg", content: Buffer.alloc(11_500_000, 5).toString("base64"), encoding: "base64" }], file);
  await verifyBridgeZipFile(file, info.written);
  await assert.rejects(writeBridgeZipFile([{ name: "p.jpg", content: "ab$=", encoding: "base64" }], path.join(dir, "bad.zip")), /invalid base64/);
  fs.rmSync(dir, { recursive: true, force: true });
});
