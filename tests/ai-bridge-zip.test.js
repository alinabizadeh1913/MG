const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createBridgeZip, writeBridgeZipFile } = require("../electron/ai/artifacts");

test("AI Bridge ZIP writer preserves nested UTF-8 paths and binary image entries", () => {
  const zip = createBridgeZip([
    { name: "PROMPTS/SPECIALIZED_MASTER_PROMPT.md", content: "# Active prompt" },
    { name: "SOURCE_CONTENT/images/page.jpg", content: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64"), encoding: "base64" },
  ]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "margyn-bridge-"));
  try {
    const file = path.join(dir, "package.zip");
    fs.writeFileSync(file, zip);
    const check = spawnSync("unzip", ["-t", file], { encoding: "utf8" });
    assert.equal(check.status, 0, check.stderr || check.stdout);
    assert.match(check.stdout, /No errors detected/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("AI Bridge ZIP writer rejects traversal paths and oversized packages", () => {
  assert.throws(() => createBridgeZip([{ name: "../outside.txt", content: "bad" }]), /Unsafe path/);
  assert.throws(() => createBridgeZip([{ name: "folder/../../outside.txt", content: "bad" }]), /Unsafe path/);
  assert.throws(() => createBridgeZip([{ name: "huge.txt", content: "x".repeat(12_000_001) }]), /12 MB/);
});


test("AI Bridge ZIP writer supports multi-page packages with hundreds of entries", () => {
  const files = Array.from({ length: 60 }, (_, index) => ({ name: `SOURCE_CONTENT/images/page-${String(index + 1).padStart(4, "0")}.jpg`, content: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64"), encoding: "base64" }));
  const zip = createBridgeZip(files);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "margyn-bridge-many-"));
  try {
    const file = path.join(dir, "many-pages.zip");
    fs.writeFileSync(file, zip);
    const check = spawnSync("unzip", ["-t", file], { encoding: "utf8" });
    assert.equal(check.status, 0, check.stderr || check.stdout);
    assert.match(check.stdout, /No errors detected/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});


test("AI Bridge ZIP writer rejects duplicate entry names and malformed base64", () => {
  assert.throws(() => createBridgeZip([{ name: "SOURCE/page.jpg", content: "x" }, { name: "SOURCE/page.jpg", content: "y" }]), /Duplicate/);
  assert.throws(() => createBridgeZip([{ name: "SOURCE/page.jpg", content: "not base64!", encoding: "base64" }]), /invalid base64/);
});


test("streamed AI Bridge ZIP writer writes valid ZIPs with the same entries and UTF-8 paths", async () => {
  const files = [
    { name: "PROMPTS/متن اصلی.md", content: "# Active prompt\n\nHello" },
    { name: "SOURCE_CONTENT/images/page-0001.jpg", content: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64"), encoding: "base64" },
    { name: "SOURCE_CONTENT/extracted_text.md", content: "Page text" },
  ];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "margyn-bridge-stream-"));
  try {
    const file = path.join(dir, "streamed.zip");
    const info = await writeBridgeZipFile(files, file);
    assert.equal(info.entries, files.length);
    assert.equal(info.bytes, fs.statSync(file).size);
    const check = spawnSync("unzip", ["-t", file], { encoding: "utf8" });
    assert.equal(check.status, 0, check.stderr || check.stdout);
    assert.match(check.stdout, /No errors detected/);
    const archiveBytes = fs.readFileSync(file);
    assert.ok(archiveBytes.includes(Buffer.from("PROMPTS/متن اصلی.md", "utf8")), "UTF-8 paths are preserved in the central directory");
    assert.ok(archiveBytes.includes(Buffer.from("SOURCE_CONTENT/images/page-0001.jpg", "utf8")));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("streamed AI Bridge ZIP writer rejects duplicate paths, traversal, and malformed base64", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "margyn-bridge-stream-invalid-"));
  try {
    await assert.rejects(writeBridgeZipFile([{ name: "../bad.txt", content: "x" }], path.join(dir, "bad.zip")), /Unsafe path/);
    await assert.rejects(writeBridgeZipFile([{ name: "a/page.jpg", content: "AAAA", encoding: "base64" }, { name: "a/page.jpg", content: "BBBB", encoding: "base64" }], path.join(dir, "dup.zip")), /Duplicate/);
    await assert.rejects(writeBridgeZipFile([{ name: "a/page.jpg", content: "not-base64!", encoding: "base64" }], path.join(dir, "b64.zip")), /invalid base64/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
