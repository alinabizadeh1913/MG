"use strict";
const zlib = require("zlib");
const path = require("path");

const MAX_ARCHIVE_BYTES = 12 * 1024 * 1024;
const MAX_ENTRIES = 1000;
const MAX_TEXT_FILES = 6;
const MAX_FILE_BYTES = 1 * 1024 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_CHARS = 300_000;
const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "csv", "json", "xml", "log", "js", "mjs", "cjs",
  "ts", "tsx", "jsx", "py", "sql", "html", "htm", "css", "scss", "yml", "yaml",
  "sh", "ps1", "toml", "ini", "diff", "mmd", "mermaid", "java", "c", "h", "cpp",
  "hpp", "cs", "go", "rs", "rb", "php", "swift", "kt", "kts", "vue", "svelte",
]);
const SENSITIVE_EXTENSIONS = new Set(["env", "pem", "key", "p12", "pfx", "keystore", "jks", "sqlite", "db"]);

function findEndOfCentralDirectory(buffer) {
  const min = Math.max(0, buffer.length - 22 - 65535);
  for (let offset = buffer.length - 22; offset >= min; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  return -1;
}

function safeLeafName(raw) {
  const value = String(raw || "").replace(/\\/g, "/");
  if (!value || value.startsWith("/") || /^[a-z]:/i.test(value) || value.split("/").some((part) => part === "..")) return null;
  const leaf = path.posix.basename(value);
  if (!leaf || leaf.startsWith(".") || leaf.length > 140) return null;
  const ext = leaf.includes(".") ? leaf.split(".").pop().toLowerCase() : "";
  if (!ext || SENSITIVE_EXTENSIONS.has(ext) || !TEXT_EXTENSIONS.has(ext)) return null;
  return leaf.replace(/[^\p{L}\p{N}._ -]/gu, "_");
}

function extractZipTextBase64(base64) {
  const encoded = String(base64 || "");
  if (!encoded || encoded.length > Math.ceil(MAX_ARCHIVE_BYTES * 4 / 3) + 8 || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
    throw new Error("The ZIP attachment is invalid or exceeds the 12 MB compressed limit.");
  }
  const archive = Buffer.from(encoded, "base64");
  if (!archive.length || archive.length > MAX_ARCHIVE_BYTES) throw new Error("The ZIP attachment exceeds the 12 MB limit.");
  const eocd = findEndOfCentralDirectory(archive);
  if (eocd < 0 || eocd + 22 > archive.length) throw new Error("This file is not a valid ZIP archive.");
  const diskNo = archive.readUInt16LE(eocd + 4);
  const centralDisk = archive.readUInt16LE(eocd + 6);
  const diskEntries = archive.readUInt16LE(eocd + 8);
  const totalEntries = archive.readUInt16LE(eocd + 10);
  const centralSize = archive.readUInt32LE(eocd + 12);
  const centralOffset = archive.readUInt32LE(eocd + 16);
  const commentLength = archive.readUInt16LE(eocd + 20);
  if (diskNo !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) throw new Error("Multi-disk ZIP archives are not supported.");
  if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error("ZIP64 archives are not supported yet.");
  if (totalEntries > MAX_ENTRIES || centralOffset + centralSize > eocd || eocd + 22 + commentLength > archive.length) throw new Error("The ZIP directory is malformed or contains too many entries.");

  const files = [];
  const centralEnd = centralOffset + centralSize;
  let cursor = centralOffset;
  let totalUncompressed = 0;
  let totalChars = 0;
  for (let index = 0; index < totalEntries; index++) {
    const entryStart = cursor;
    if (cursor + 46 > centralEnd || archive.readUInt32LE(cursor) !== 0x02014b50) throw new Error("The ZIP central directory is malformed.");
    const creatorVersion = archive.readUInt16LE(cursor + 4);
    const flags = archive.readUInt16LE(cursor + 8);
    const method = archive.readUInt16LE(cursor + 10);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const fileCommentLength = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const externalAttributes = archive.readUInt32LE(cursor + 38);
    const next = cursor + 46 + nameLength + extraLength + fileCommentLength;
    if (next > centralEnd) throw new Error("The ZIP directory entry is truncated.");
    const nameBytes = archive.subarray(cursor + 46, cursor + 46 + nameLength);
    const rawName = (flags & 0x0800) ? new TextDecoder("utf-8", { fatal: true }).decode(nameBytes) : nameBytes.toString("utf8");
    cursor = next;

    if (rawName.endsWith("/") || files.length >= MAX_TEXT_FILES) continue;
    // Unix ZIP symlinks are never followed or treated as source files.
    const creatorOs = (creatorVersion >>> 8) & 0xff;
    const unixMode = externalAttributes >>> 16;
    if (creatorOs === 3 && (unixMode & 0xf000) === 0xa000) continue;
    const safeName = safeLeafName(rawName);
    if (!safeName) continue;
    if (flags & 0x0001) throw new Error(`Encrypted ZIP entry is not supported: ${safeName}`);
    if (method !== 0 && method !== 8) continue;
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) throw new Error("ZIP64 entries are not supported yet.");
    if (uncompressedSize > MAX_FILE_BYTES || totalUncompressed + uncompressedSize > MAX_TOTAL_BYTES) throw new Error("The ZIP expands beyond the 2 MB text extraction limit.");
    if (compressedSize > 0 && uncompressedSize / compressedSize > 200) throw new Error(`Suspicious compression ratio in ${safeName}; extraction was stopped for safety.`);
    if (localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`Invalid local ZIP header for ${safeName}.`);
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataStart < localOffset || dataEnd > centralOffset) throw new Error(`Truncated or overlapping ZIP data for ${safeName}.`);
    const compressed = archive.subarray(dataStart, dataEnd);
    let decoded;
    try {
      decoded = method === 0 ? Buffer.from(compressed) : zlib.inflateRawSync(compressed, { maxOutputLength: MAX_FILE_BYTES });
    } catch {
      throw new Error(`Could not safely decompress ${safeName}.`);
    }
    if (decoded.length !== uncompressedSize) throw new Error(`ZIP size mismatch for ${safeName}.`);
    const expectedCrc = archive.readUInt32LE(entryStart + 16);
    if (crc32(decoded) !== expectedCrc) throw new Error(`ZIP integrity check failed for ${safeName}.`);
    totalUncompressed += decoded.length;
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(decoded); }
    catch { continue; } // A binary or unsupported-encoding file is skipped, never coerced to garbage text.
    if (!text.trim()) continue;
    totalChars += text.length;
    if (totalChars > MAX_TOTAL_CHARS) throw new Error("The ZIP contains more than 300,000 characters of text. Attach a smaller archive.");
    files.push({ name: safeName, text, size: decoded.length });
  }
  if (cursor !== centralEnd) throw new Error("The ZIP central directory size does not match its entries.");
  if (!files.length) throw new Error("No supported text or source-code files were found in this ZIP.");
  return { files, count: files.length, totalBytes: totalUncompressed, totalChars };
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

module.exports = {
  extractZipTextBase64,
  MAX_ARCHIVE_BYTES,
  MAX_TEXT_FILES,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  MAX_TOTAL_CHARS,
};
