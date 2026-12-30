#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const source = path.join(root, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs");
const publicDir = path.join(root, "public");
const destination = path.join(publicDir, "pdf.worker.min.mjs");

try {
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error("pdfjs-dist/build/pdf.worker.min.mjs is missing. Install the locked pdfjs-dist dependency before building MARGYN.");
  }
  fs.mkdirSync(publicDir, { recursive: true });
  const temporary = `${destination}.tmp-${process.pid}`;
  fs.copyFileSync(source, temporary);
  fs.renameSync(temporary, destination);
  if (fs.statSync(destination).size < 1024) throw new Error("The copied PDF.js worker is unexpectedly small or invalid.");
  console.log(`[MARGYN] Copied PDF.js worker (${fs.statSync(destination).size} bytes) to public/.`);
} catch (error) {
  console.error(`[MARGYN] ${error.message}`);
  process.exitCode = 1;
}
