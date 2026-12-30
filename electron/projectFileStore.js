"use strict";

const fsDefault = require("fs");
const pathDefault = require("path");
const crypto = require("crypto");

// Must fit a 512 MB PDF after Base64 expansion (~683 MB), plus project metadata.
const MAX_PROJECT_BYTES = 768 * 1024 * 1024;
const MAX_EMBEDDED_PDF_BYTES = 512 * 1024 * 1024;

function isPdfBuffer(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value || []);
  const limit = Math.min(bytes.length, 1024);
  return bytes.length >= 8 && bytes.subarray(0, limit).indexOf(Buffer.from("%PDF-", "ascii")) >= 0;
}

function validateProjectData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("The selected file is not a valid MARGYN project.");
  }
  if (typeof data.fileName === "string" && data.fileName.length > 512) {
    throw new Error("The project name is too long.");
  }
  if (data.lastPage != null && (!Number.isSafeInteger(data.lastPage) || data.lastPage < 1 || data.lastPage > 1_000_000)) {
    throw new Error("Invalid saved reader page in the project.");
  }
  if (data.scale != null && (typeof data.scale !== "number" || !Number.isFinite(data.scale) || data.scale <= 0 || data.scale > 10)) {
    throw new Error("Invalid saved reader zoom in the project.");
  }
  if (data.canvasBg != null && (typeof data.canvasBg !== "string" || data.canvasBg.length > 128)) {
    throw new Error("Invalid saved canvas background in the project.");
  }
  if (data.fileBase64 != null) {
    if (typeof data.fileBase64 !== "string") throw new Error("Invalid project PDF payload.");
    if (data.fileBase64.length > Math.ceil(MAX_EMBEDDED_PDF_BYTES * 4 / 3) + 8) {
      throw new Error("The PDF embedded in this project exceeds the supported size limit.");
    }
    if (data.fileBase64.length > 0) {
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data.fileBase64) || data.fileBase64.length % 4 !== 0) {
        throw new Error("The embedded PDF data is not valid Base64.");
      }
      const pdf = Buffer.from(data.fileBase64, "base64");
      if (pdf.length > MAX_EMBEDDED_PDF_BYTES || !isPdfBuffer(pdf)) {
        throw new Error("The embedded document is not a valid PDF.");
      }
    }
  }
  for (const field of ["sessions", "drawings", "notes"]) {
    const value = data[field];
    if (value != null && typeof value !== "string" && !Array.isArray(value)) {
      throw new Error(`Invalid ${field} data in the project.`);
    }
  }
  return data;
}

function atomicWrite(targetPath, bytes, fs = fsDefault, path = pathDefault) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const token = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  const temp = `${targetPath}.tmp-${token}`;
  const previous = `${targetPath}.replace-${token}`;
  const fd = fs.openSync(temp, "wx", 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  let movedOld = false;
  let installedNew = false;
  try {
    if (fs.existsSync(targetPath)) {
      // Do not touch the existing destination unless it was successfully moved
      // to the recovery name. On Windows, antivirus/indexer locks can make this
      // first rename fail; deleting the original in that case would lose data.
      fs.renameSync(targetPath, previous);
      movedOld = true;
    }
    fs.renameSync(temp, targetPath);
    installedNew = true;
    if (movedOld) {
      try { fs.unlinkSync(previous); }
      catch { /* leave the previous version as a recoverable sidecar */ }
    }
  } catch (error) {
    if (installedNew) {
      try { fs.unlinkSync(targetPath); } catch {}
    }
    if (movedOld) {
      try {
        if (!fs.existsSync(targetPath)) fs.renameSync(previous, targetPath);
      } catch { /* retain the recovery file if the OS still locks it */ }
    }
    try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch {}
    throw error;
  }
}

function createProjectFileStore({ fs = fsDefault, path = pathDefault } = {}) {
  function read(filePath) {
    if (typeof filePath !== "string" || path.extname(filePath).toLowerCase() !== ".margyn") return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_PROJECT_BYTES) {
      throw new Error("The MARGYN project file is empty or exceeds the 768 MB limit.");
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    validateProjectData(parsed);
    return { data: parsed, filePath };
  }

  function write(filePath, data) {
    validateProjectData(data);
    const json = JSON.stringify(data, null, 2);
    const bytes = Buffer.from(json, "utf8");
    if (bytes.length > MAX_PROJECT_BYTES) throw new Error("The MARGYN project exceeds the 768 MB export limit.");
    const target = path.extname(filePath).toLowerCase() === ".margyn" ? filePath : `${filePath}.margyn`;
    atomicWrite(target, bytes, fs, path);
    return target;
  }

  return Object.freeze({ read, write });
}

module.exports = {
  createProjectFileStore,
  validateProjectData,
  isPdfBuffer,
  atomicWrite,
  MAX_PROJECT_BYTES,
  MAX_EMBEDDED_PDF_BYTES,
};
