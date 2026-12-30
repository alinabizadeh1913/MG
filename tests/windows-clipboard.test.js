"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { createWindowsFileClipboardWriter } = require("../electron/ai/windowsClipboard");

function fakePowerShellSpawn() {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;
    child.stdin.on("data", (chunk) => {
      const lines = String(chunk).split(/\r?\n/).filter(Boolean);
      for (const _line of lines) child.stdout.write("MARGYN_OK\n");
    });
    child.kill = () => {
      if (child.killed) return false;
      child.killed = true;
      process.nextTick(() => child.emit("exit", 0));
      return true;
    };
    setImmediate(() => child.stdout.write("MARGYN_READY\n"));
    return child;
  };
  return { spawnImpl, calls };
}

test("Windows clipboard writer prewarms once and reuses one STA worker for repeated ZIP copies", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "margyn-clipboard-"));
  const zip = path.join(dir, "lesson.zip");
  await fs.writeFile(zip, "zip-bytes");
  const mock = fakePowerShellSpawn();
  const writer = createWindowsFileClipboardWriter({ platform: "win32", spawnImpl: mock.spawnImpl, idleMs: 10_000, prewarmIdleMs: 10_000 });
  try {
    assert.equal(await writer.prewarm(), true);
    assert.equal(mock.calls.length, 1);
    await writer.copyFileReferenceToClipboard(zip);
    await writer.copyFileReferenceToClipboard(zip);
    assert.equal(mock.calls.length, 1, "warm PowerShell process is reused rather than relaunched for each copy");
    assert.match(mock.calls[0].args.join(" "), /-STA/);
    const workerScript = Buffer.from(mock.calls[0].args.at(-1), "base64").toString("utf16le");
    assert.match(workerScript, /Clipboard\]::GetFileDropList\(\)/, "worker verifies that Windows retained the file reference");
    assert.match(workerScript, /OrdinalIgnoreCase/, "verification compares normalized Windows paths");
  } finally {
    writer.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("Windows file clipboard mode stays explicit on non-Windows platforms", async () => {
  const writer = createWindowsFileClipboardWriter({ platform: "linux", spawnImpl: () => { throw new Error("must not spawn"); } });
  assert.equal(await writer.prewarm(), false);
  await assert.rejects(writer.copyFileReferenceToClipboard("/not-used.zip"), /Windows only/);
  writer.dispose();
});

test("a hung clipboard worker is retried, then a verified one-shot clipboard fallback succeeds", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "margyn-clipboard-"));
  const zip = path.join(dir, "quiz.zip");
  await fs.writeFile(zip, "zip-bytes");
  let spawned = 0;
  const calls = [];
  const spawnImpl = (_command, args, options) => {
    spawned++;
    calls.push(args);
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.kill = () => { process.nextTick(() => child.emit("exit", 1)); };
    if (options.stdio === "ignore") setImmediate(() => child.emit("exit", 0));
    else setImmediate(() => child.stdout.write("MARGYN_READY\n")); // never answers a copy request
    return child;
  };
  const writer = createWindowsFileClipboardWriter({ platform: "win32", spawnImpl, requestTimeoutMs: 30, retryTimeoutMs: 30 });
  try {
    assert.equal(await writer.copyFileReferenceToClipboard(zip), true);
    assert.equal(spawned, 3);
    const fallbackScript = Buffer.from(calls[2].at(-1), "base64").toString("utf16le");
    assert.match(fallbackScript, /Clipboard\]::GetFileDropList\(\)/, "one-shot fallback verifies the copied ZIP instead of trusting exit code");
    assert.match(fallbackScript, /\[StringComparison\]::OrdinalIgnoreCase/);
  } finally { writer.dispose(); await fs.rm(dir, { recursive: true, force: true }); }
});
