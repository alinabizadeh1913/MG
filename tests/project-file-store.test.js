"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createProjectFileStore, validateProjectData, isPdfBuffer } = require("../electron/projectFileStore");

async function fixture(t) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "margyn-project-file-"));
  const store = createProjectFileStore();
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  return { root, store };
}

test(".margyn export/import round-trips blank and PDF-backed project payloads", async (t) => {
  const { root, store } = await fixture(t);
  const blank = { version: "1.0", fileName: "Blank page", isBlank: true, totalPages: 1, fileBase64: "", sessions: "encrypted", drawings: [], notes: [] };
  const blankPath = store.write(path.join(root, "blank.margyn"), blank);
  assert.deepEqual(store.read(blankPath).data, blank);

  const pdf = Buffer.from("%PDF-1.7\nminimal test fixture\n%%EOF", "ascii");
  const project = { version: "1.0", fileName: "Reader", isBlank: false, fileBase64: pdf.toString("base64"), sessions: [], drawings: [], notes: [], ai: "encrypted-ai-data" };
  const projectPath = store.write(path.join(root, "reader"), project);
  assert.equal(projectPath, path.join(root, "reader.margyn"));
  assert.deepEqual(store.read(projectPath).data, project);
  assert.equal(isPdfBuffer(pdf), true);
});

test(".margyn reader rejects malformed JSON, non-object payloads and corrupt embedded PDFs", async (t) => {
  const { root, store } = await fixture(t);
  const malformed = path.join(root, "bad.margyn");
  await fs.promises.writeFile(malformed, "{");
  assert.throws(() => store.read(malformed));
  const array = path.join(root, "array.margyn");
  await fs.promises.writeFile(array, "[]");
  assert.throws(() => store.read(array), /valid MARGYN project/i);
  assert.throws(() => validateProjectData({ fileBase64: Buffer.from("not pdf").toString("base64") }), /valid PDF/i);
  assert.equal(store.read(path.join(root, "not-a-project.json")), null);
});

test("project payloads accept legacy encrypted strings while checking field shapes", () => {
  assert.doesNotThrow(() => validateProjectData({ version: "1.0", fileName: "Legacy", fileBase64: "", sessions: "legacy-cipher", drawings: "legacy-cipher", notes: "legacy-cipher" }));
  assert.throws(() => validateProjectData({ sessions: { bad: true } }), /Invalid sessions/i);
});


test("failed atomic replacement never deletes the existing project file", async (t) => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "margyn-project-lock-"));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  const target = path.join(root, "existing.margyn");
  const original = JSON.stringify({ version: "1.0", fileBase64: "", sessions: "old", drawings: "old", notes: "old" });
  await fs.promises.writeFile(target, original);
  const injectedFs = new Proxy(fs, {
    get(base, prop) {
      if (prop === "renameSync") return (from, to) => {
        if (from === target) throw Object.assign(new Error("simulated Windows file lock"), { code: "EPERM" });
        return base.renameSync(from, to);
      };
      const value = base[prop];
      return typeof value === "function" ? value.bind(base) : value;
    },
  });
  const store = createProjectFileStore({ fs: injectedFs, path });
  assert.throws(() => store.write(target, { version: "1.0", fileBase64: "", sessions: "new", drawings: "new", notes: "new" }), /simulated Windows file lock/);
  assert.equal(await fs.promises.readFile(target, "utf8"), original);
});

test("project file limit can contain the configured maximum PDF after Base64 expansion", () => {
  const { MAX_PROJECT_BYTES, MAX_EMBEDDED_PDF_BYTES } = require("../electron/projectFileStore");
  assert.ok(MAX_PROJECT_BYTES > Math.ceil(MAX_EMBEDDED_PDF_BYTES * 4 / 3));
});
