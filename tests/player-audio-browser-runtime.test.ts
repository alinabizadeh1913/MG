import test from "node:test";
import assert from "node:assert/strict";
import { createZipBlob } from "@/lib/zipArchive";

test("browser ZIP fallback creates a valid ZIP with nested UTF-8 filenames and binary data", async () => {
  const blob = createZipBlob([
    { name: "README_FIRST.md", content: "MARGYN audio lesson" },
    { name: "SOURCE_CONTENT/extracted_text.md", content: "سلام دنیا" },
    { name: "SOURCE_CONTENT/images/page-0001.jpg", content: "/9j/4AAQSkZJRg==", encoding: "base64" },
  ]);
  assert.equal(blob.type, "application/zip");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50, "local file header signature");
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50, "end of central directory signature");
  assert.equal(view.getUint16(bytes.length - 12, true), 3, "entry count");

  const centralOffset = view.getUint32(bytes.length - 6, true);
  assert.equal(view.getUint32(centralOffset, true), 0x02014b50, "central directory signature");
  const names: string[] = [];
  let cursor = centralOffset;
  for (let index = 0; index < 3; index++) {
    assert.equal(view.getUint32(cursor, true), 0x02014b50);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    names.push(new TextDecoder().decode(bytes.slice(cursor + 46, cursor + 46 + nameLength)));
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  assert.deepEqual(names, [
    "README_FIRST.md",
    "SOURCE_CONTENT/extracted_text.md",
    "SOURCE_CONTENT/images/page-0001.jpg",
  ]);
});

test("browser ZIP fallback rejects path traversal and duplicate entry names", () => {
  assert.throws(() => createZipBlob([{ name: "../escape.txt", content: "no" }]), /Unsafe path/);
  assert.throws(() => createZipBlob([
    { name: "same.txt", content: "one" },
    { name: "same.txt", content: "two" },
  ]), /Duplicate ZIP package path/);
});
