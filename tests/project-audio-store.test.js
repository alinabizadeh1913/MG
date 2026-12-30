"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createProjectAudioStore } = require("../electron/projectAudioStore");

const mp3 = () => Buffer.from("ID3\x04\x00\x00\x00\x00\x00\x00MARGYN-VOICE-DATA", "binary");
const m4a = () => Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "margyn-project-audio-"));
  const userDataDir = path.join(root, "user-data");
  const sourceDir = path.join(root, "source");
  await fs.mkdir(sourceDir, { recursive: true });
  const mp3Path = path.join(sourceDir, "lesson.mp3");
  const m4aPath = path.join(sourceDir, "lesson.m4a");
  await fs.writeFile(mp3Path, mp3());
  await fs.writeFile(m4aPath, m4a());
  const store = createProjectAudioStore({ userDataDir });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, userDataDir, sourceDir, mp3Path, m4aPath, store };
}

test("stores one audio file per project and page, and can reload the exact bytes", async (t) => {
  const { userDataDir, mp3Path, store } = await setup(t);
  const projectA = path.join(userDataDir, "..", "projects", "biology.margyn");
  const projectB = path.join(userDataDir, "..", "projects", "physics.margyn");

  const saved = await store.saveFromFile(projectA, 1, mp3Path);
  assert.equal(saved.exists, true);
  assert.equal(saved.page, 1);
  assert.equal(saved.extension, "mp3");
  assert.equal(saved.fileName, "page-0001.mp3");
  assert.match(saved.projectId, /^[a-f0-9]{64}$/);
  assert.equal((await store.info(projectA, 1)).exists, true);
  assert.equal((await store.info(projectA, 2)).exists, false);
  assert.equal((await store.info(projectB, 1)).exists, false);

  const loaded = await store.load(projectA, 1);
  assert.equal(loaded.mime, "audio/mpeg");
  assert.deepEqual(Buffer.from(loaded.data), mp3());
  assert.equal((await fs.readdir(path.join(userDataDir, "project-audio"))).length, 1);
});


test("provides a safe managed playback path without copying audio bytes into the renderer", async (t) => {
  const { mp3Path, store } = await setup(t);
  const project = path.join(os.tmpdir(), "margyn-streamed-playback-project.margyn");
  await store.saveFromFile(project, 5, mp3Path);
  const playback = await store.getPlaybackFile(project, 5);
  assert.equal(playback.exists, undefined);
  assert.equal(playback.extension, "mp3");
  assert.equal(playback.mime, "audio/mpeg");
  assert.equal(playback.bytes, (await fs.stat(mp3Path)).size);
  assert.equal(path.basename(playback.filePath), "page-0005.mp3");
  assert.equal("data" in playback, false);
  assert.equal(await store.getPlaybackFile(project, 6), null);
});

test("rejects a second audio track for the same project page, even with another extension", async (t) => {
  const { mp3Path, m4aPath, store } = await setup(t);
  const project = path.join(os.tmpdir(), "margyn-one-track-project.margyn");
  await store.saveFromFile(project, 3, mp3Path);
  await assert.rejects(store.saveFromFile(project, 3, m4aPath), /already has an imported audio file/i);
  assert.equal((await store.info(project, 3)).extension, "mp3");
});

test("validates file type and page/project identity before storing", async (t) => {
  const { root, store } = await setup(t);
  const fake = path.join(root, "not-audio.mp3");
  await fs.writeFile(fake, "This is only text, not an MP3 file.");
  await assert.rejects(store.saveFromFile("project.margyn", 1, fake), /does not look like a valid audio file/i);
  await assert.rejects(store.info("", 1), /Open a PDF\/project/i);
  await assert.rejects(store.info("project.margyn", 0), /page number is invalid/i);
});

test("serializes concurrent imports so only one page audio wins", async (t) => {
  const { mp3Path, m4aPath, store } = await setup(t);
  const project = path.join(os.tmpdir(), "margyn-concurrent-project.margyn");
  const results = await Promise.allSettled([
    store.saveFromFile(project, 4, mp3Path),
    store.saveFromFile(project, 4, m4aPath),
  ]);
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(results.filter((item) => item.status === "rejected").length, 1);
  assert.equal((await store.info(project, 4)).exists, true);
});


test("moves pre-project PDF audio into the newly saved project identity", async (t) => {
  const { mp3Path, store } = await setup(t);
  const pdfPath = path.join(os.tmpdir(), "margyn-unsaved-source.pdf");
  const projectPath = path.join(os.tmpdir(), "margyn-saved-project.margyn");
  await store.saveFromFile(pdfPath, 2, mp3Path);
  const moved = await store.moveProject(pdfPath, projectPath);
  assert.equal(moved.movedPages, 1);
  assert.equal((await store.info(pdfPath, 2)).exists, false);
  assert.equal((await store.info(projectPath, 2)).exists, true);
  assert.deepEqual(Buffer.from((await store.load(projectPath, 2)).data), mp3());
});

test("refuses project-audio migration when the destination page already owns a voice track", async (t) => {
  const { mp3Path, m4aPath, store } = await setup(t);
  const pdfPath = path.join(os.tmpdir(), "margyn-unsaved-conflict.pdf");
  const projectPath = path.join(os.tmpdir(), "margyn-existing-conflict.margyn");
  await store.saveFromFile(pdfPath, 2, mp3Path);
  await store.saveFromFile(projectPath, 2, m4aPath);
  await assert.rejects(store.moveProject(pdfPath, projectPath), /already has audio for page 2/i);
  assert.equal((await store.info(pdfPath, 2)).exists, true);
  assert.equal((await store.info(projectPath, 2)).extension, "m4a");
});

test("refuses project-audio migration while a page import lock exists before the audio file is written", async (t) => {
  const { userDataDir, store } = await setup(t);
  const pdfPath = path.join(os.tmpdir(), "margyn-importing-source.pdf");
  const projectPath = path.join(os.tmpdir(), "margyn-importing-destination.margyn");
  const projectId = require("node:crypto").createHash("sha256")
    .update(path.resolve(pdfPath), "utf8").digest("hex");
  const projectDir = path.join(userDataDir, "project-audio", projectId);
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(path.join(projectDir, "page-0002.import.lock"), "locked");
  await assert.rejects(store.moveProject(pdfPath, projectPath), /currently being imported/i);
});


test("explicit replacement swaps a page track safely, including a different extension", async (t) => {
  const { mp3Path, m4aPath, store } = await setup(t);
  const project = path.join(os.tmpdir(), "margyn-replace-track-project.margyn");
  await store.saveFromFile(project, 8, mp3Path);
  const replaced = await store.replaceFromFile(project, 8, m4aPath);
  assert.equal(replaced.extension, "m4a");
  assert.equal(replaced.fileName, "page-0008.m4a");
  assert.deepEqual(Buffer.from((await store.load(project, 8)).data), m4a());
  const dir = path.join(store.rootDir, replaced.projectId);
  assert.deepEqual((await fs.readdir(dir)).filter((name) => /^page-0008\.(?:mp3|m4a)$/.test(name)), ["page-0008.m4a"]);
});

test("failed replacement preserves the previous voice and deletion is page/project isolated", async (t) => {
  const { root, mp3Path, store } = await setup(t);
  const projectA = path.join(root, "project-a.margyn");
  const projectB = path.join(root, "project-b.margyn");
  const invalid = path.join(root, "invalid.wav");
  await fs.writeFile(invalid, "not an audio stream");
  await store.saveFromFile(projectA, 2, mp3Path);
  await store.saveFromFile(projectA, 3, mp3Path);
  await store.saveFromFile(projectB, 2, mp3Path);
  await assert.rejects(store.replaceFromFile(projectA, 2, invalid), /does not look like a valid audio file/i);
  assert.deepEqual(Buffer.from((await store.load(projectA, 2)).data), mp3());
  const deleted = await store.deletePageAudio(projectA, 2);
  assert.equal(deleted.deleted, true);
  assert.equal((await store.info(projectA, 2)).exists, false);
  assert.equal((await store.info(projectA, 3)).exists, true);
  assert.equal((await store.info(projectB, 2)).exists, true);
  assert.equal((await store.deletePageAudio(projectA, 2)).deleted, false);
});

test("replacement and deletion share the page import lock", async (t) => {
  const { userDataDir, mp3Path, m4aPath, store } = await setup(t);
  const project = path.join(userDataDir, "locked-project.margyn");
  await store.saveFromFile(project, 6, mp3Path);
  const projectId = require("node:crypto").createHash("sha256")
    .update(path.resolve(project), "utf8").digest("hex");
  const lockPath = path.join(userDataDir, "project-audio", projectId, "page-0006.import.lock");
  await fs.writeFile(lockPath, "locked");
  await assert.rejects(store.replaceFromFile(project, 6, m4aPath), /operation is already in progress/i);
  await assert.rejects(store.deletePageAudio(project, 6), /operation is already in progress/i);
  await fs.unlink(lockPath);
  assert.equal((await store.info(project, 6)).extension, "mp3");
});
