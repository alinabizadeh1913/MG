#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

function localAssetPath(raw, htmlFile, outDir) {
  const value = String(raw || "").trim();
  if (!value || value.startsWith("#") || value.startsWith("data:") || value.startsWith("blob:") || /^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  const clean = decodeURIComponent(value.split(/[?#]/, 1)[0]);
  if (!clean) return null;
  return clean.startsWith("/")
    ? path.resolve(outDir, `.${clean}`)
    : path.resolve(path.dirname(htmlFile), clean);
}

function verifyPackageLayout({ rootDir = path.resolve(__dirname, ".."), fsImpl = fs, pathImpl = path } = {}) {
  const outDir = pathImpl.join(rootDir, "out");
  const electronDir = pathImpl.join(rootDir, "electron");
  const htmlPath = pathImpl.join(outDir, "index.html");
  const wasmPath = pathImpl.join(outDir, "sql-wasm.wasm");
  const pdfWorkerPath = pathImpl.join(outDir, "pdf.worker.min.mjs");
  const builderPath = pathImpl.join(rootDir, "electron-builder.yml");
  const mainPath = pathImpl.join(electronDir, "main.js");
  const preloadPath = pathImpl.join(electronDir, "preload.js");
  const failures = [];

  for (const [file, label] of [
    [htmlPath, "out/index.html"],
    [wasmPath, "out/sql-wasm.wasm"],
    [pdfWorkerPath, "out/pdf.worker.min.mjs"],
    [builderPath, "electron-builder.yml"],
    [mainPath, "electron/main.js"],
    [preloadPath, "electron/preload.js"],
    [pathImpl.join(rootDir, "package.json"), "package.json"],
  ]) {
    if (!fsImpl.existsSync(file) || !fsImpl.statSync(file).isFile()) failures.push(`${label} is missing.`);
  }

  if (fsImpl.existsSync(wasmPath) && fsImpl.statSync(wasmPath).size < 8) failures.push("out/sql-wasm.wasm is empty or invalid.");
  if (fsImpl.existsSync(pdfWorkerPath) && fsImpl.statSync(pdfWorkerPath).size < 1024) failures.push("out/pdf.worker.min.mjs is empty or invalid.");

  if (fsImpl.existsSync(builderPath)) {
    const config = fsImpl.readFileSync(builderPath, "utf8");
    for (const required of ['"electron/**/*"', '"out/**/*"', '"package.json"']) {
      if (!config.includes(required)) failures.push(`electron-builder.yml does not include ${required}.`);
    }
  }

  if (fsImpl.existsSync(mainPath)) {
    const main = fsImpl.readFileSync(mainPath, "utf8");
    const relativeRequires = [...main.matchAll(/require\(["'](\.{1,2}\/[^"']+)["']\)/g)].map((m) => m[1]);
    for (const request of relativeRequires) {
      const base = pathImpl.resolve(electronDir, request);
      const candidates = [base, `${base}.js`, `${base}.json`, pathImpl.join(base, "index.js")];
      if (!candidates.some((candidate) => fsImpl.existsSync(candidate) && fsImpl.statSync(candidate).isFile())) {
        failures.push(`electron/main.js has an unresolved local dependency: ${request}.`);
      }
    }
    if (!main.includes('path.join(__dirname, "..", "out", "sql-wasm.wasm")') && !main.includes('path.join(__dirname, "..", "out", "sql-wasm.wasm"')) {
      // The secondary public/ path may also be used, but the packaged static
      // export must remain an explicit candidate.
      if (!main.includes('"out", "sql-wasm.wasm"')) failures.push("Electron main process has no packaged sql-wasm.wasm path.");
    }
  }

  let htmlFiles = 0;
  if (fsImpl.existsSync(outDir) && fsImpl.statSync(outDir).isDirectory()) {
    const walk = (dir) => {
      for (const entry of fsImpl.readdirSync(dir, { withFileTypes: true })) {
        const file = pathImpl.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.isFile() && entry.name.toLowerCase().endsWith(".html")) {
          htmlFiles++;
          const html = fsImpl.readFileSync(file, "utf8");
          for (const match of html.matchAll(/\b(?:src|href)\s*=\s*(["'])(.*?)\1/gi)) {
            const asset = localAssetPath(match[2], file, outDir);
            if (asset && !fsImpl.existsSync(asset)) {
              failures.push(`${pathImpl.relative(outDir, file)} references a missing local asset: ${match[2]}.`);
            }
          }
        }
      }
    };
    walk(outDir);
  }
  if (!htmlFiles) failures.push("out/ contains no exported HTML pages.");
  if (failures.length) throw new Error(`Electron package-layout verification failed:\n- ${failures.join("\n- ")}`);
  return { htmlFiles, wasmBytes: fsImpl.statSync(wasmPath).size, pdfWorkerBytes: fsImpl.statSync(pdfWorkerPath).size, verified: true };
}

if (require.main === module) {
  try {
    const result = verifyPackageLayout();
    console.log(`[MARGYN] Electron package layout verified: ${result.htmlFiles} HTML file(s), sql-wasm.wasm ${result.wasmBytes} bytes, PDF.js worker ${result.pdfWorkerBytes} bytes.`);
  } catch (error) {
    console.error(`[MARGYN] ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { verifyPackageLayout, localAssetPath };
