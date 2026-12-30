"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createManagedLibrary } = require("../electron/localLibrary");

async function fixture(t) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "margyn-library-"));
  const libraryPath = path.join(root, "userData", "library");
  await fs.promises.mkdir(libraryPath, { recursive: true });
  const service = createManagedLibrary({ fs, path, getLibraryPath: () => libraryPath });
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  return { root, libraryPath, service };
}

test("managed library stats count only top-level regular cached files and bytes", async (t) => {
  const { libraryPath, service } = await fixture(t);
  await fs.promises.writeFile(path.join(libraryPath, "one.pdf"), Buffer.alloc(13));
  await fs.promises.writeFile(path.join(libraryPath, "two.pdf"), Buffer.alloc(29));
  await fs.promises.mkdir(path.join(libraryPath, "ignored-folder"));
  await fs.promises.writeFile(path.join(libraryPath, "ignored-folder", "nested.pdf"), Buffer.alloc(100));
  assert.deepEqual(await service.stats(), { files: 2, bytes: 42 });
});

test("clear removes only managed top-level files and reports deleted bytes", async (t) => {
  const { root, libraryPath, service } = await fixture(t);
  await fs.promises.writeFile(path.join(libraryPath, "one.pdf"), Buffer.alloc(13));
  await fs.promises.writeFile(path.join(libraryPath, "two.pdf"), Buffer.alloc(29));
  await fs.promises.mkdir(path.join(libraryPath, "ignored-folder"));
  await fs.promises.writeFile(path.join(libraryPath, "ignored-folder", "nested.pdf"), "keep");
  const external = path.join(root, "original.pdf");
  await fs.promises.writeFile(external, "original stays");

  assert.deepEqual(await service.clear(), { deletedFiles: 2, deletedBytes: 42, failedFiles: 0 });
  assert.deepEqual(await service.stats(), { files: 0, bytes: 0 });
  assert.equal(await fs.promises.readFile(path.join(libraryPath, "ignored-folder", "nested.pdf"), "utf8"), "keep");
  assert.equal(await fs.promises.readFile(external, "utf8"), "original stays");
});

test("single-file delete refuses paths outside the managed library", async (t) => {
  const { root, libraryPath, service } = await fixture(t);
  const external = path.join(root, "outside.pdf");
  await fs.promises.writeFile(external, "do not delete");
  await assert.rejects(service.deleteFile(external), /outside the managed MARGYN library/);
  assert.equal(await fs.promises.readFile(external, "utf8"), "do not delete");
  await assert.rejects(service.deleteFile(`${libraryPath}-escape${path.sep}file.pdf`), /outside the managed MARGYN library/);
});

test("single-file delete removes an existing managed file and is idempotent", async (t) => {
  const { libraryPath, service } = await fixture(t);
  const target = path.join(libraryPath, "managed.pdf");
  await fs.promises.writeFile(target, "managed");
  assert.equal(await service.deleteFile(target), true);
  assert.equal(await service.deleteFile(target), true);
  assert.deepEqual(await service.stats(), { files: 0, bytes: 0 });
});

test("managed library refuses to follow a symlinked root outside userData", async (t) => {
  const { root, libraryPath, service } = await fixture(t);
  const external = path.join(root, "external-library");
  await fs.promises.mkdir(external, { recursive: true });
  const protectedFile = path.join(external, "keep.pdf");
  await fs.promises.writeFile(protectedFile, "must remain");
  await fs.promises.rmdir(libraryPath);
  try {
    await fs.promises.symlink(external, libraryPath, process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    if (process.platform === "win32" && (error.code === "EPERM" || error.code === "EACCES")) {
      t.skip("Windows symlink/junction creation is not permitted in this environment");
      return;
    }
    throw error;
  }
  await assert.rejects(service.clear(), /root is not a regular directory/);
  await assert.rejects(service.stats(), /root is not a regular directory/);
  assert.equal(await fs.promises.readFile(protectedFile, "utf8"), "must remain");
});
