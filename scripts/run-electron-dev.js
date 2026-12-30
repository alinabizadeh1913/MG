#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const ROOT = path.resolve(__dirname, "..");
const NODE = process.execPath;

const ensure = spawnSync(NODE, [path.join(__dirname, "ensure-electron.js")], {
  cwd: ROOT,
  stdio: "inherit",
  env: process.env,
  windowsHide: true,
});
if (ensure.error || ensure.status !== 0) {
  console.error("[MARGYN Electron] Development launch stopped because the Electron binary is not ready.");
  process.exit(ensure.status || 1);
}

const electronCli = path.join(ROOT, "node_modules", "electron", "cli.js");
if (!require("node:fs").existsSync(electronCli)) {
  console.error("[MARGYN Electron] Electron CLI is missing. Run npm ci and npm run electron:install.");
  process.exit(1);
}

const child = spawn(NODE, [electronCli, "."], {
  cwd: ROOT,
  stdio: "inherit",
  windowsHide: false,
  env: {
    ...process.env,
    ELECTRON_START_URL: process.env.ELECTRON_START_URL || "http://localhost:3000",
    NODE_ENV: process.env.NODE_ENV || "development",
  },
});

let stopping = false;
const stop = (signal) => {
  if (stopping) return;
  stopping = true;
  if (!child.killed) child.kill(signal);
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
child.on("error", (error) => {
  console.error(`[MARGYN Electron] Could not launch Electron: ${error.message}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
