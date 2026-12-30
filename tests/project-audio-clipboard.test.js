"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { readWindowsFileClipboard } = require("../electron/projectAudioClipboard");

function mockedSpawn(output, exitCode = 0) {
  return () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    queueMicrotask(() => {
      if (output) child.stdout.write(`${output}\r\n`);
      child.emit("close", exitCode);
    });
    return child;
  };
}

test("file clipboard shortcut is explicitly limited to Windows and points other platforms to the picker", async () => {
  await assert.rejects(
    readWindowsFileClipboard({ platform: "darwin" }),
    /supported on Windows.*Use Import audio/i,
  );
});

test("decodes one copied Windows Explorer file path from the clipboard", async () => {
  const filePath = "C:\\Users\\Student\\Downloads\\biology lesson.mp3";
  const encoded = Buffer.from(filePath, "utf8").toString("base64");
  const paths = await readWindowsFileClipboard({
    platform: "win32",
    spawnImpl: mockedSpawn(`MARGYN_FILES:["${encoded}"]`),
  });
  assert.deepEqual(paths, [filePath]);
});

test("rejects an empty or malformed Windows file clipboard", async () => {
  await assert.rejects(
    readWindowsFileClipboard({ platform: "win32", spawnImpl: mockedSpawn("MARGYN_EMPTY") }),
    /does not contain a copied file/i,
  );
  await assert.rejects(
    readWindowsFileClipboard({ platform: "win32", spawnImpl: mockedSpawn("MARGYN_FILES:not-json") }),
    /malformed/i,
  );
});
