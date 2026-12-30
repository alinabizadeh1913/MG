#!/usr/bin/env node
"use strict";

/**
 * Fail a production build if the HTML that Electron will actually load does not
 * allow sql.js WebAssembly. This catches stale/incorrect static-export output
 * before electron-builder packages it into an installer.
 */
const fs = require("node:fs");
const path = require("node:path");

function findHtmlFiles(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findHtmlFiles(full));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith(".html")) found.push(full);
  }
  return found;
}

function readCspFromHtml(html, file) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if (!/\bhttp-equiv\s*=\s*(["'])content-security-policy\1/i.test(tag)) continue;
    const match = tag.match(/\bcontent\s*=\s*(["'])(.*?)\1/i);
    if (match) return match[2].replace(/&amp;/g, "&").replace(/&#x27;|&#39;/gi, "'");
  }
  throw new Error(`${path.relative(process.cwd(), file)} is missing its Content-Security-Policy meta tag.`);
}

function verifyBuild(outDir = path.resolve(__dirname, "..", "out")) {
  if (!fs.existsSync(outDir) || !fs.statSync(outDir).isDirectory()) {
    throw new Error(`Production export directory not found: ${outDir}. Run the production Next.js build first.`);
  }

  const htmlFiles = findHtmlFiles(outDir);
  if (htmlFiles.length === 0) throw new Error("Production export contains no HTML files; refusing to package an unverified renderer.");

  const wasmPath = path.join(outDir, "sql-wasm.wasm");
  if (!fs.existsSync(wasmPath) || !fs.statSync(wasmPath).isFile() || fs.statSync(wasmPath).size < 8) {
    throw new Error("out/sql-wasm.wasm is missing or invalid. Run npm install/postinstall before building MARGYN.");
  }

  const failures = [];
  for (const file of htmlFiles) {
    try {
      const csp = readCspFromHtml(fs.readFileSync(file, "utf8"), file);
      const scriptSrc = csp.split(";").map((part) => part.trim()).find((part) => /^script-src\b/i.test(part));
      if (!scriptSrc) throw new Error("CSP has no script-src directive.");
      if (!/(^|\s)'wasm-unsafe-eval'(?:\s|$)/.test(scriptSrc)) {
        throw new Error("script-src does not permit the WebAssembly compilation required by sql.js.");
      }
      if (/(^|\s)'unsafe-eval'(?:\s|$)/.test(scriptSrc)) {
        throw new Error("Production script-src must not enable general JavaScript unsafe-eval.");
      }
      const mediaSrc = csp.split(";").map((part) => part.trim()).find((part) => /^media-src\b/i.test(part));
      if (!mediaSrc || !/(^|\s)margyn-audio:(?:\s|$)/.test(mediaSrc)) {
        throw new Error("media-src does not permit the secure MARGYN streamed page-audio protocol.");
      }
    } catch (error) {
      failures.push(`${path.relative(process.cwd(), file)}: ${error.message}`);
    }
  }

  if (failures.length) {
    throw new Error(`Production CSP verification failed:\n- ${failures.join("\n- ")}\nRefusing to package this renderer. Rebuild from the corrected source and inspect the generated out/*.html files.`);
  }

  return { htmlFiles: htmlFiles.length, wasmBytes: fs.statSync(wasmPath).size };
}

if (require.main === module) {
  try {
    const result = verifyBuild();
    console.log(`[MARGYN] Production CSP verified in ${result.htmlFiles} HTML file(s); sql-wasm.wasm is ${result.wasmBytes} bytes.`);
  } catch (error) {
    console.error(`[MARGYN] ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { findHtmlFiles, readCspFromHtml, verifyBuild };
