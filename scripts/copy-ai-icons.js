"use strict";
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const source = path.join(root, "node_modules", "@lobehub", "icons-static-svg", "icons");
const target = path.join(root, "public", "ai-icons");

if (!fs.existsSync(source)) {
  console.warn("[MARGYN] Lobe static SVG package is not installed yet; bundled public/ai-icons light/dark SVGs remain available as offline brand fallbacks.");
  process.exit(0);
}

fs.mkdirSync(target, { recursive: true });
const files = fs.readdirSync(source).filter((name) => name.toLowerCase().endsWith(".svg"));
let copied = 0;
for (const name of files) {
  const from = path.join(source, name);
  const to = path.join(target, name);
  if (!fs.statSync(from).isFile()) continue;
  fs.copyFileSync(from, to);
  copied += 1;
}
console.log(`[MARGYN] Copied ${copied} local AI brand/model SVG icons.`);
