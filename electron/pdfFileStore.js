"use strict";

const fsDefault = require("fs");
const pathDefault = require("path");
const { isPdfBuffer, atomicWrite } = require("./projectFileStore");

const MAX_PDF_BYTES = 512 * 1024 * 1024;

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array || ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  throw new Error("Invalid PDF data.");
}

function validatePdf(data) {
  const bytes = toBuffer(data);
  if (bytes.length < 8 || bytes.length > MAX_PDF_BYTES || !isPdfBuffer(bytes)) {
    throw new Error("The file is not a valid PDF or exceeds the 512 MB limit.");
  }
  return bytes;
}

function createPdfFileStore({ fs = fsDefault, path = pathDefault } = {}) {
  function read(filePath, { copyToLibrary } = {}) {
    if (typeof filePath !== "string" || path.extname(filePath).toLowerCase() !== ".pdf") return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 8 || stat.size > MAX_PDF_BYTES) return null;
    const data = validatePdf(fs.readFileSync(filePath));
    return { data, name: path.basename(filePath), ...(copyToLibrary ? { copyToLibrary: true } : {}) };
  }
  function write(filePath, data) {
    const bytes = validatePdf(data);
    const target = path.extname(filePath).toLowerCase() === ".pdf" ? filePath : `${filePath}.pdf`;
    atomicWrite(target, bytes, fs, path);
    return target;
  }
  return Object.freeze({ read, write });
}

module.exports = { createPdfFileStore, validatePdf, isPdfBuffer, MAX_PDF_BYTES };
