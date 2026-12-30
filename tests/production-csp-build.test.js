"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { verifyBuild } = require("../scripts/verify-production-csp");

function fixture(t, csp) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "margyn-csp-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "sql-wasm.wasm"), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
  fs.writeFileSync(path.join(root, "index.html"), `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}"></head><body></body></html>`);
  return root;
}

test("production export verification accepts the narrow WebAssembly permission", (t) => {
  const root = fixture(t, "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; media-src 'self' margyn-audio:");
  assert.deepEqual(verifyBuild(root), { htmlFiles: 1, wasmBytes: 8 });
});

test("production export verification rejects stale CSP that blocks sql.js WebAssembly", (t) => {
  const root = fixture(t, "default-src 'self'; script-src 'self' 'unsafe-inline'");
  assert.throws(() => verifyBuild(root), /does not permit the WebAssembly compilation/);
});

test("production export verification rejects general unsafe-eval", (t) => {
  const root = fixture(t, "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'");
  assert.throws(() => verifyBuild(root), /must not enable general JavaScript unsafe-eval/);
});

test("production export verification requires the sql.js wasm payload", (t) => {
  const root = fixture(t, "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'");
  fs.unlinkSync(path.join(root, "sql-wasm.wasm"));
  assert.throws(() => verifyBuild(root), /sql-wasm\.wasm is missing/);
});


test("production export verification requires the secure streamed page-audio media source", (t) => {
  const root = fixture(t, "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; media-src 'self' blob: data:");
  assert.throws(() => verifyBuild(root), /media-src does not permit the secure MARGYN streamed page-audio protocol/);
});
