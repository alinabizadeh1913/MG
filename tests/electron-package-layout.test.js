"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { verifyPackageLayout } = require("../scripts/verify-electron-package-layout");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "margyn-package-layout-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "out", "_next", "static"), { recursive: true });
  fs.mkdirSync(path.join(root, "electron"), { recursive: true });
  fs.writeFileSync(path.join(root, "out", "index.html"), '<html><script src="/_next/static/app.js"></script><link href="/_next/static/app.css" rel="stylesheet"></html>');
  fs.writeFileSync(path.join(root, "out", "_next", "static", "app.js"), "void 0;");
  fs.writeFileSync(path.join(root, "out", "_next", "static", "app.css"), "body{}");
  fs.writeFileSync(path.join(root, "out", "sql-wasm.wasm"), Buffer.from([0,97,115,109,1,0,0,0]));
  fs.writeFileSync(path.join(root, "out", "pdf.worker.min.mjs"), "// PDF.js worker fixture\n".padEnd(2048, " "));
  fs.writeFileSync(path.join(root, "electron", "main.js"), 'require("./runtimeMode"); const p = path.join(__dirname, "..", "out", "sql-wasm.wasm");');
  fs.writeFileSync(path.join(root, "electron", "preload.js"), "void 0;");
  fs.writeFileSync(path.join(root, "electron", "runtimeMode.js"), "module.exports = {}; ");
  fs.writeFileSync(path.join(root, "electron-builder.yml"), 'files:\n  - "electron/**/*"\n  - "out/**/*"\n  - "package.json"\n');
  fs.writeFileSync(path.join(root, "package.json"), '{"name":"margyn"}');
  return root;
}

test("packaged layout verifies static HTML assets, Electron entrypoints and sql.js WASM", (t) => {
  const root = fixture(t);
  const result = verifyPackageLayout({ rootDir: root });
  assert.equal(result.verified, true);
  assert.equal(result.htmlFiles, 1);
  assert.equal(result.wasmBytes, 8);
});

test("packaged layout requires the PDF.js worker used by reader and AI PDF parsing", (t) => {
  const root = fixture(t);
  fs.unlinkSync(path.join(root, "out", "pdf.worker.min.mjs"));
  assert.throws(() => verifyPackageLayout({ rootDir: root }), /out\/pdf\.worker\.min\.mjs is missing/);
});

test("packaged layout blocks building when an exported HTML asset is missing", (t) => {
  const root = fixture(t);
  fs.unlinkSync(path.join(root, "out", "_next", "static", "app.js"));
  assert.throws(() => verifyPackageLayout({ rootDir: root }), /references a missing local asset/);
});
