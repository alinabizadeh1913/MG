"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDataLifecycle, isResetOwnedName } = require("../electron/dataLifecycle");

async function fixture(t) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "margyn-data-lifecycle-"));
  const userData = path.join(root, "Roaming", "MARGYN");
  const service = createDataLifecycle({ userDataDir: userData });
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  return { root, userData, service };
}

test("user-data bootstrap creates the single canonical database root and managed folders", async (t) => {
  const { userData, service } = await fixture(t);
  const paths = service.ensureDirectories();
  assert.equal(paths.userData, userData);
  assert.ok(fs.statSync(userData).isDirectory());
  assert.ok(fs.statSync(paths.documentLibrary).isDirectory());
  assert.ok(fs.statSync(paths.aiBackups).isDirectory());
  assert.ok(fs.statSync(paths.projectAudio).isDirectory());
  assert.equal(paths.projectAudio, path.join(userData, "project-audio"));
  assert.equal(paths.coreDatabase, path.join(userData, "margyn.db"));
  assert.equal(paths.aiDatabase, path.join(userData, "margyn_ai.db"));
});

test("Reset removes all known MARGYN-managed data but preserves encryption keys and user exports", async (t) => {
  const { root, userData, service } = await fixture(t);
  service.ensureDirectories();
  const names = [
    "margyn.db", "margyn.db.bak", "margyn_ai.db", "margyn_ai.db.bak",
    "active_document.pdf", "last_dir.txt", "ai-credentials.json",
    "ai-key-vault.json", "ai-policy.json", "ai-model-health.json",
    "margyn.db.tmp-123-abc", "margyn.db.bak.tmp-123-abc",
    "margyn.db.restore-123-abc", "margyn_ai.db.corrupt-123",
    "active_document.pdf.tmp-123-abc", "ai-key-vault.json.tmp-123",
  ];
  for (const name of names) await fs.promises.writeFile(path.join(userData, name), "managed data");
  await fs.promises.writeFile(path.join(userData, "margyn.key"), "encryption-key");
  await fs.promises.writeFile(path.join(userData, "margyn.key.legacy-123"), "legacy-key");
  await fs.promises.writeFile(path.join(userData, "other-user-file.txt"), "unmanaged sentinel");
  await fs.promises.writeFile(path.join(userData, "library", "cached.pdf"), "cached");
  await fs.promises.writeFile(path.join(userData, "ai-backups", "margyn_ai-2026.db"), "backup");
  await fs.promises.mkdir(path.join(userData, "project-audio", "project-hash"), { recursive: true });
  await fs.promises.writeFile(path.join(userData, "project-audio", "project-hash", "page-0001.mp3"), "audio");
  const externalProject = path.join(root, "outside.margyn");
  const externalPdf = path.join(root, "original.pdf");
  const rootProfileProject = path.join(userData, "profile-project.MARGYN");
  const libraryProject = path.join(userData, "library", "exports", "library-project.margyn");
  const backupFolderProject = path.join(userData, "ai-backups", "user-project.margyn");
  await fs.promises.mkdir(path.dirname(libraryProject), { recursive: true });
  await fs.promises.writeFile(externalProject, "user export");
  await fs.promises.writeFile(externalPdf, "original pdf");
  await fs.promises.writeFile(rootProfileProject, "project saved under userData root");
  await fs.promises.writeFile(libraryProject, "project saved under managed library");
  await fs.promises.writeFile(backupFolderProject, "project saved under managed backups");

  const result = service.reset();
  for (const name of names) assert.equal(fs.existsSync(path.join(userData, name)), false, `${name} should be removed`);
  assert.equal(fs.existsSync(path.join(userData, "library", "cached.pdf")), false);
  assert.equal(fs.existsSync(path.join(userData, "ai-backups", "margyn_ai-2026.db")), false);
  assert.equal(fs.existsSync(path.join(userData, "project-audio", "project-hash", "page-0001.mp3")), false);
  assert.equal(fs.readFileSync(path.join(userData, "margyn.key"), "utf8"), "encryption-key");
  assert.equal(fs.readFileSync(path.join(userData, "margyn.key.legacy-123"), "utf8"), "legacy-key");
  assert.equal(fs.readFileSync(path.join(userData, "other-user-file.txt"), "utf8"), "unmanaged sentinel");
  assert.equal(fs.readFileSync(externalProject, "utf8"), "user export");
  assert.equal(fs.readFileSync(externalPdf, "utf8"), "original pdf");
  assert.equal(fs.readFileSync(rootProfileProject, "utf8"), "project saved under userData root");
  assert.equal(fs.readFileSync(libraryProject, "utf8"), "project saved under managed library");
  assert.equal(fs.readFileSync(backupFolderProject, "utf8"), "project saved under managed backups");
  assert.ok(result.removedItems.includes("margyn.db"));
  assert.ok(fs.statSync(path.join(userData, "library")).isDirectory());
  assert.ok(fs.statSync(path.join(userData, "ai-backups")).isDirectory());
  assert.ok(fs.statSync(path.join(userData, "project-audio")).isDirectory());
});

test("reset file matcher does not include unrelated files", () => {
  assert.equal(isResetOwnedName("margyn.db.tmp-123"), true);
  assert.equal(isResetOwnedName("margyn_ai.db.corrupt-123"), true);
  assert.equal(isResetOwnedName("margyn.db.bak.tmp-123"), true);
  assert.equal(isResetOwnedName("active_document.pdf.tmp-123"), true);
  assert.equal(isResetOwnedName(".margyn-reset-1234-a1b2c3d4"), true);
  assert.equal(isResetOwnedName("user-notes.txt"), false);
  assert.equal(isResetOwnedName("margyn.key"), false);
});

test("managed library symlinks are moved as links and never traversed by reset", async (t) => {
  if (process.platform === "win32") t.skip("Symlink permissions are not guaranteed in the Windows test sandbox.");
  const { root, userData, service } = await fixture(t);
  service.ensureDirectories();
  const external = path.join(root, "outside-library");
  await fs.promises.mkdir(external);
  const keep = path.join(external, "keep.pdf");
  await fs.promises.writeFile(keep, "keep me");
  await fs.promises.rmdir(path.join(userData, "library"));
  await fs.promises.symlink(external, path.join(userData, "library"), "dir");
  service.reset();
  assert.equal(fs.readFileSync(keep, "utf8"), "keep me");
  assert.ok(fs.lstatSync(path.join(userData, "library")).isDirectory());
  assert.equal(fs.lstatSync(path.join(userData, "library")).isSymbolicLink(), false);
});


test("a later Reset retries removal of a stale interrupted-reset staging folder", async (t) => {
  const { userData, service } = await fixture(t);
  service.ensureDirectories();
  const staleStage = path.join(userData, ".margyn-reset-1234-a1b2c3d4");
  await fs.promises.mkdir(staleStage);
  await fs.promises.writeFile(path.join(staleStage, "ai-key-vault.json"), "encrypted secret data");
  service.ensureDirectories();
  assert.equal(fs.existsSync(staleStage), false);
});
