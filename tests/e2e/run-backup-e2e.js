"use strict";
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const electron = require("electron");

const work = fs.mkdtempSync(path.join(os.tmpdir(), "margyn-e2e-"));
const phases = [["seed", "profile-a"], ["export", "profile-a"], ["stage", "profile-b"], ["restore-check", "profile-b"]];
for (const [phase, profile] of phases) {
  const dir = path.join(work, profile);
  fs.mkdirSync(dir, { recursive: true });
  const flags = process.platform === "linux" ? ["--no-sandbox"] : [];
  const run = spawnSync(electron, [...flags, path.join(__dirname, "backup-electron.js")], {
    env: { ...process.env, PHASE: phase, DIR: dir, WORK: work }, stdio: "inherit", timeout: 90000,
  });
  if (run.status !== 0) process.exit(1);
}
fs.rmSync(work, { recursive: true, force: true });
