"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createPdfFileStore, validatePdf } = require("../electron/pdfFileStore");

async function fixture(t) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "margyn-pdf-file-"));
  const store = createPdfFileStore();
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  return { root, store };
}

test("PDF export writes atomically and PDF import reads validated bytes", async (t) => {
  const { root, store } = await fixture(t);
  const data = Buffer.from("%PDF-1.7\nPDF roundtrip\n%%EOF", "ascii");
  const file = store.write(path.join(root, "export"), data);
  assert.equal(file, path.join(root, "export.pdf"));
  const opened = store.read(file);
  assert.equal(opened.name, "export.pdf");
  assert.deepEqual(opened.data, data);
});

test("PDF reader and writer reject wrong extensions, bad signatures and empty payloads", async (t) => {
  const { root, store } = await fixture(t);
  await fs.promises.writeFile(path.join(root, "fake.pdf"), "not a pdf");
  assert.throws(() => store.read(path.join(root, "fake.pdf")), /valid PDF/i);
  assert.equal(store.read(path.join(root, "fake.txt")), null);
  assert.throws(() => validatePdf(Buffer.alloc(0)), /valid PDF/i);
  assert.throws(() => store.write(path.join(root, "bad.pdf"), Buffer.from("bad")), /valid PDF/i);
});
