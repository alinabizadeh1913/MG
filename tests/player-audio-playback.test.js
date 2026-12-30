"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createProjectAudioProtocolHandler, parseByteRange } = require("../electron/projectAudioProtocol");

const token = "a".repeat(64);

test("audio byte-range parsing supports exact, open-ended and suffix seeks", () => {
  assert.deepEqual(parseByteRange("bytes=4-9", 20), { start: 4, end: 9, length: 6 });
  assert.deepEqual(parseByteRange("bytes=4-", 20), { start: 4, end: 19, length: 16 });
  assert.deepEqual(parseByteRange("bytes=-5", 20), { start: 15, end: 19, length: 5 });
  assert.deepEqual(parseByteRange("bytes=18-80", 20), { start: 18, end: 19, length: 2 });
  assert.deepEqual(parseByteRange("bytes=20-", 20), { invalid: true });
  assert.deepEqual(parseByteRange("bytes=3-1", 20), { invalid: true });
  assert.deepEqual(parseByteRange("bytes=1-2,4-5", 20), { invalid: true });
});

test("custom audio protocol streams only the requested byte range from disk", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "margyn-audio-stream-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "voice.mp3");
  const content = Buffer.from("0123456789ABCDEFGHIJ");
  await fs.writeFile(filePath, content);
  const handler = createProjectAudioProtocolHandler({
    store: { getPlaybackFile: async () => ({ filePath, mime: "audio/mpeg", bytes: content.length }) },
    resolveToken: (value) => value === token ? { projectPath: "project.margyn", page: 1 } : null,
  });

  const response = await handler({
    url: `margyn-audio://play/${token}`,
    method: "GET",
    headers: new Headers({ Range: "bytes=5-11" }),
  });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), `bytes 5-11/${content.length}`);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-length"), "7");
  assert.equal(response.headers.get("content-type"), "audio/mpeg");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), content.subarray(5, 12));
});

test("custom audio protocol supports HEAD and rejects invalid or unknown playback tokens", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "margyn-audio-head-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "voice.mp3");
  await fs.writeFile(filePath, Buffer.from("ID3-voice"));
  const handler = createProjectAudioProtocolHandler({
    store: { getPlaybackFile: async () => ({ filePath, mime: "audio/mpeg", bytes: 9 }) },
    resolveToken: (value) => value === token ? { projectPath: "project.margyn", page: 2 } : null,
  });

  const head = await handler({ url: `margyn-audio://play/${token}`, method: "HEAD", headers: new Headers() });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "9");
  assert.equal(await head.text(), "");

  const invalidRange = await handler({
    url: `margyn-audio://play/${token}`,
    method: "GET",
    headers: new Headers({ Range: "bytes=90-" }),
  });
  assert.equal(invalidRange.status, 416);
  assert.equal(invalidRange.headers.get("content-range"), "bytes */9");

  const unknown = await handler({ url: `margyn-audio://play/${"b".repeat(64)}`, method: "GET", headers: new Headers() });
  assert.equal(unknown.status, 404);
});

test("player uses streamed disk playback and keeps media time, seeking, speed and volume connected", () => {
  const fs = require("node:fs");
  const root = path.join(__dirname, "..");
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const player = read("src/components/reader/TextToSpeechControl.tsx");
  const preload = read("electron/preload.js");
  const main = read("electron/main.js");
  const csp = read("src/app/layout.tsx");

  assert.match(player, /projectAudioPlaybackSource/);
  assert.match(player, /requestAnimationFrame\(tick\)/);
  assert.match(player, /audio\.playbackRate = playbackRate/);
  assert.match(player, /audio\.volume = volume/);
  assert.match(player, /onRateChange=/);
  assert.match(player, /onVolumeChange=/);
  assert.match(player, /onEnded=\{\(event\) =>/);
  assert.match(player, /event\.currentTarget\.currentTime = 0/);
  assert.match(player, /seekBy\(-10\)/);
  assert.match(player, /seekBy\(10\)/);
  assert.match(preload, /projectAudioPlaybackSource/);
  assert.match(main, /protocol\.handle\("margyn-audio"/);
  assert.match(csp, /media-src[^;]*margyn-audio:/);
  assert.doesNotMatch(player, /onTimeUpdate=\{\(event\) => setCurrentTime/);
});
