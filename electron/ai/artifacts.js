"use strict";
const { Buffer } = require("buffer");
const fsPromises = require("node:fs/promises");
const { crc32: nativeCrc32 } = require("node:zlib");

const MAX_FILES = 5;
const MAX_FILE_BYTES = 1_500_000;
const MAX_TOTAL_BYTES = 7_000_000;
const ALLOWED_EXTENSIONS = new Set([
  "md", "txt", "json", "csv", "html", "htm", "xml", "svg", "css", "js", "ts", "tsx", "jsx",
  "py", "sql", "yml", "yaml", "sh", "ps1", "diff", "mmd", "toml", "ini", "env.example",
]);

function sanitizeName(value, fallback = "artifact.txt") {
  const leaf = String(value || fallback).replace(/\\/g, "/").split("/").pop() || fallback;
  const cleaned = leaf.replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/^\.+/, "").slice(0, 100);
  const ext = cleaned.includes(".") ? cleaned.split(".").pop().toLowerCase() : "";
  if (!cleaned || !ext || !ALLOWED_EXTENSIONS.has(ext)) throw new Error("This file type is not allowed for AI-generated text artifacts.");
  return cleaned;
}

// Node's native zlib implementation is substantially faster than a JS byte loop
// for the multi-megabyte JPEG entries produced by AI Bridge exports.
function crc32(buffer) {
  return nativeCrc32(buffer) >>> 0;
}
function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/** Small dependency-free ZIP writer (UTF-8 names, stored entries, no extraction). */
function createZip(files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_FILES) throw new Error("Choose between 1 and 5 files for the ZIP archive.");
  const entries = [];
  let total = 0;
  for (let i = 0; i < files.length; i++) {
    const item = files[i] || {};
    const name = sanitizeName(item.name, `artifact-${i + 1}.txt`);
    const data = Buffer.from(String(item.content || ""), "utf8");
    if (!data.length || data.length > MAX_FILE_BYTES) throw new Error(`${name} is empty or exceeds the 1.5 MB per-file limit.`);
    total += data.length;
    if (total > MAX_TOTAL_BYTES) throw new Error("The combined ZIP content exceeds 7 MB.");
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    entries.push({ nameBytes, data, crc });
  }
  const dt = dosDateTime();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filenames
    local.writeUInt16LE(0, 8); // stored, no compression
    local.writeUInt16LE(dt.time, 10);
    local.writeUInt16LE(dt.day, 12);
    local.writeUInt32LE(entry.crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(entry.nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, entry.nameBytes, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(dt.time, 12);
    central.writeUInt16LE(dt.day, 14);
    central.writeUInt32LE(entry.crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(entry.nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, entry.nameBytes);
    offset += local.length + entry.nameBytes.length + entry.data.length;
  }
  const centralBuffer = Buffer.concat(centralParts);
  const localBuffer = Buffer.concat(localParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(localBuffer.length, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([localBuffer, centralBuffer, end]);
}

module.exports = { sanitizeName, createZip, MAX_FILE_BYTES, MAX_TOTAL_BYTES, MAX_FILES };

/** ZIP writer for the AI Bridge. Supports safe nested paths and binary image entries. */
function createBridgeZip(files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 850) throw new Error("AI Bridge packages must contain 1–850 files.");
  const entries = [];
  const names = new Set();
  let total = 0;
  for (const [index, item] of files.entries()) {
    const raw = String(item && item.name || `file-${index + 1}.txt`).replace(/\\/g, "/");
    const parts = raw.split("/");
    if (parts.some((part) => !part || part === "." || part === ".." || !/^[\p{L}\p{N}._ -]+$/u.test(part))) throw new Error("Unsafe path in AI Bridge package.");
    const name = parts.join("/");
    if (names.has(name)) throw new Error(`Duplicate AI Bridge package path: ${name}`);
    names.add(name);
    const rawContent = String(item && item.content || "");
    if (item.encoding === "base64" && (!rawContent || !isBase64Text(rawContent))) throw new Error(`${name} contains invalid base64 data.`);
    const data = item.encoding === "base64" ? Buffer.from(rawContent, "base64") : Buffer.from(rawContent, "utf8");
    if (!data.length) throw new Error(`${name} is empty.`);
    if (data.length > 12_000_000) throw new Error(`${name} exceeds the 12 MB per-file limit.`);
    total += data.length;
    if (total > 24_000_000) throw new Error("AI Bridge package exceeds the 24 MB total limit.");
    const nameBytes = Buffer.from(name, "utf8");
    entries.push({ nameBytes, data, crc: crc32(data) });
  }
  const dt = dosDateTime();
  const localParts = [], centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); local.writeUInt16LE(dt.time, 10); local.writeUInt16LE(dt.day, 12);
    local.writeUInt32LE(entry.crc, 14); local.writeUInt32LE(entry.data.length, 18); local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(entry.nameBytes.length, 26); local.writeUInt16LE(0, 28);
    localParts.push(local, entry.nameBytes, entry.data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(0, 10); central.writeUInt16LE(dt.time, 12); central.writeUInt16LE(dt.day, 14);
    central.writeUInt32LE(entry.crc, 16); central.writeUInt32LE(entry.data.length, 20); central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(entry.nameBytes.length, 28); central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36); central.writeUInt32LE(0, 38); central.writeUInt32LE(offset, 42);
    centralParts.push(central, entry.nameBytes);
    offset += local.length + entry.nameBytes.length + entry.data.length;
  }
  const centralBuffer = Buffer.concat(centralParts), localBuffer = Buffer.concat(localParts), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12); end.writeUInt32LE(localBuffer.length, 16); end.writeUInt16LE(0, 20);
  return Buffer.concat([localBuffer, centralBuffer, end]);
}


/**
 * Write an AI Bridge ZIP directly to disk without building one giant Buffer.
 * Entries are stored (not deflated): PDF page images are already JPEG-compressed,
 * and avoiding a compression pass keeps CPU use and latency low. Only one entry
 * is decoded from base64 at a time, which bounds the additional native memory.
 */
// A grouped regex such as (?:x{4})* overflows the stack on multi-megabyte input.
function isBase64Text(value) {
  return value.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(value);
}

async function writeBridgeZipFile(files, filePath) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 850) {
    throw new Error("AI Bridge packages must contain 1–850 files.");
  }

  const names = new Set();
  const entries = [];
  let total = 0;
  for (const [index, item] of files.entries()) {
    const raw = String(item && item.name || `file-${index + 1}.txt`).replace(/\\/g, "/");
    const parts = raw.split("/");
    if (parts.some((part) => !part || part === "." || part === ".." || !/^[\p{L}\p{N}._ -]+$/u.test(part))) {
      throw new Error("Unsafe path in AI Bridge package.");
    }
    const name = parts.join("/");
    if (names.has(name)) throw new Error(`Duplicate AI Bridge package path: ${name}`);
    names.add(name);

    const content = String(item && item.content || "");
    if (!content) throw new Error(`${name} is empty.`);
    const isBase64 = item && item.encoding === "base64";
    if (isBase64 && !isBase64Text(content)) {
      throw new Error(`${name} contains invalid base64 data.`);
    }
    const size = isBase64 ? Buffer.byteLength(content, "base64") : Buffer.byteLength(content, "utf8");
    if (!size) throw new Error(`${name} is empty.`);
    if (size > 12_000_000) throw new Error(`${name} exceeds the 12 MB per-file limit.`);
    total += size;
    if (total > 24_000_000) throw new Error("AI Bridge package exceeds the 24 MB total limit.");
    entries.push({ name, nameBytes: Buffer.from(name, "utf8"), content, isBase64, size, sourceItem: item });
  }

  const dt = dosDateTime();
  const centralParts = [];
  const written = [];
  let position = 0;
  let handle;
  let createdFile = false;
  const writeAll = async (buffer) => {
    if (!buffer.length) return;
    let offset = 0;
    while (offset < buffer.length) {
      const result = await handle.write(buffer, offset, buffer.length - offset, position + offset);
      if (!result.bytesWritten) throw new Error("Could not complete the AI Bridge ZIP write.");
      offset += result.bytesWritten;
    }
    position += buffer.length;
  };
  // One vectored filesystem write per ZIP entry (header + UTF-8 path + payload).
  // Handle partial writes explicitly so large archives remain correct on every FS.
  const writeParts = async (parts) => {
    const buffers = parts.filter((part) => part && part.length);
    let index = 0;
    while (index < buffers.length) {
      const result = await handle.writev(buffers.slice(index), position);
      if (!result.bytesWritten) throw new Error("Could not complete the AI Bridge ZIP write.");
      position += result.bytesWritten;
      let consumed = result.bytesWritten;
      while (index < buffers.length && consumed >= buffers[index].length) {
        consumed -= buffers[index].length;
        index++;
      }
      if (consumed > 0 && index < buffers.length) buffers[index] = buffers[index].subarray(consumed);
    }
  };

  try {
    handle = await fsPromises.open(filePath, "wx");
    createdFile = true;
    for (const entry of entries) {
      // Decode only the current image/text entry; previous entry buffers are
      // released before the next one is processed.
      const data = entry.isBase64 ? Buffer.from(entry.content, "base64") : Buffer.from(entry.content, "utf8");
      if (data.length !== entry.size) throw new Error(`${entry.name} has an invalid encoded size.`);
      const crc = crc32(data);
      const localOffset = position;
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0x0800, 6);
      local.writeUInt16LE(0, 8); // JPEGs are already compressed; store for speed.
      local.writeUInt16LE(dt.time, 10);
      local.writeUInt16LE(dt.day, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(entry.nameBytes.length, 26);
      local.writeUInt16LE(0, 28);
      await writeParts([local, entry.nameBytes, data]);

      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(20, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(0x0800, 8);
      central.writeUInt16LE(0, 10);
      central.writeUInt16LE(dt.time, 12);
      central.writeUInt16LE(dt.day, 14);
      central.writeUInt32LE(crc, 16);
      central.writeUInt32LE(data.length, 20);
      central.writeUInt32LE(data.length, 24);
      central.writeUInt16LE(entry.nameBytes.length, 28);
      central.writeUInt16LE(0, 30);
      central.writeUInt16LE(0, 32);
      central.writeUInt16LE(0, 34);
      central.writeUInt16LE(0, 36);
      central.writeUInt32LE(0, 38);
      central.writeUInt32LE(localOffset, 42);
      centralParts.push(central, entry.nameBytes);
      written.push({ name: entry.name, size: data.length, crc, offset: localOffset });

      // Release the decoded string from both the descriptor and this IPC payload
      // as soon as the entry reaches disk; large multi-page exports then do not
      // retain all Base64 images until the entire ZIP finishes.
      entry.content = "";
      try { if (entry.sourceItem && typeof entry.sourceItem === "object") entry.sourceItem.content = ""; } catch {}
      entry.sourceItem = null;
    }

    const centralOffset = position;
    const centralBuffer = Buffer.concat(centralParts);
    await writeAll(centralBuffer);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralBuffer.length, 12);
    end.writeUInt32LE(centralOffset, 16);
    end.writeUInt16LE(0, 20);
    await writeAll(end);
    await handle.sync();
    return { bytes: position, entries: entries.length, written };
  } catch (error) {
    try { await handle?.close(); } catch {}
    handle = null;
    if (createdFile) { try { await fsPromises.unlink(filePath); } catch {} }
    throw error;
  } finally {
    try { await handle?.close(); } catch {}
  }
}


/**
 * Read a finished package back from disk and compare every entry with what was
 * meant to be written. Uses one fixed 256 KB buffer, whatever the package size.
 */
async function verifyBridgeZipFile(filePath, written) {
  const fail = (detail) => new Error(`The AI Bridge ZIP failed verification (${detail}). Please export again.`);
  const handle = await fsPromises.open(filePath, "r");
  try {
    const { size } = await handle.stat();
    const chunk = Buffer.alloc(256 * 1024);
    const readExact = async (target, length, position) => {
      let offset = 0;
      while (offset < length) {
        const { bytesRead } = await handle.read(target, offset, length - offset, position + offset);
        if (!bytesRead) throw fail("truncated file");
        offset += bytesRead;
      }
      return target.subarray(0, length);
    };
    if (size < 22) throw fail("truncated file");
    const end = await readExact(Buffer.alloc(22), 22, size - 22);
    if (end.readUInt32LE(0) !== 0x06054b50 || end.readUInt16LE(10) !== written.length) throw fail("directory is incomplete");
    const centralSize = end.readUInt32LE(12);
    const centralOffset = end.readUInt32LE(16);
    if (centralOffset + centralSize !== size - 22) throw fail("directory position is wrong");
    const central = await readExact(Buffer.alloc(centralSize), centralSize, centralOffset);
    let cursor = 0;
    for (const entry of written) {
      if (cursor + 46 > central.length || central.readUInt32LE(cursor) !== 0x02014b50) throw fail("directory is damaged");
      const nameLength = central.readUInt16LE(cursor + 28);
      const name = central.toString("utf8", cursor + 46, cursor + 46 + nameLength);
      if (name !== entry.name || central.readUInt32LE(cursor + 16) !== entry.crc || central.readUInt32LE(cursor + 24) !== entry.size) throw fail(`${entry.name} metadata differs`);
      cursor += 46 + nameLength;
      let position = entry.offset + 30 + nameLength;
      let remaining = entry.size;
      let crc = 0;
      while (remaining > 0) {
        const part = await readExact(chunk, Math.min(chunk.length, remaining), position);
        crc = nativeCrc32(part, crc);
        position += part.length;
        remaining -= part.length;
      }
      if ((crc >>> 0) !== entry.crc) throw fail(`${entry.name} content differs`);
    }
  } finally {
    await handle.close();
  }
}

module.exports.writeBridgeZipFile = writeBridgeZipFile;
module.exports.verifyBridgeZipFile = verifyBridgeZipFile;
module.exports.createBridgeZip = createBridgeZip;
