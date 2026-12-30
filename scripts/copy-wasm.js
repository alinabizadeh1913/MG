#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const source = path.join(root, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
const publicDir = path.join(root, "public");
const destination = path.join(publicDir, "sql-wasm.wasm");

try {
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error("sql.js/dist/sql-wasm.wasm is missing. Install the locked sql.js dependency before building MARGYN.");
  }
  fs.mkdirSync(publicDir, { recursive: true });
  fs.copyFileSync(source, destination);
  const size = fs.statSync(destination).size;
  if (size < 8) throw new Error("The copied sql.js WebAssembly binary is unexpectedly small or invalid.");
  console.log(`[MARGYN] Copied sql.js WebAssembly (${size} bytes) to public/.`);
} catch (error) {
  console.error(`[MARGYN] ${error.message}`);
  process.exitCode = 1;
}
