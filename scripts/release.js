#!/usr/bin/env node
/**
 * MARGYN · Production Release Pipeline
 *
 * Safety guarantees:
 *  - The pipeline stops immediately when cleaning or TypeScript validation fails.
 *  - A failed validation never reaches electron-builder and is never committed.
 *  - The production build must succeed before Git staging/commit is attempted.
 *  - Full diagnostics are preserved and printed on failure.
 */

const { execSync, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const MAX_BUFFER = 100 * 1024 * 1024;

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  white: "\x1b[37m",
};

const log = (message = "") => console.log(`  ${message}`);
const stripAnsi = (value) => String(value).replace(/\x1b\[[0-9;]*m/g, "");

function drawBox(title, lines = []) {
  const width = Math.max(66, stripAnsi(title).length + 4, ...lines.map((line) => stripAnsi(line).length + 4));
  log(`${C.cyan}${C.bold}╔${"═".repeat(width - 2)}╗${C.reset}`);
  log(`${C.cyan}${C.bold}║${C.reset} ${C.bold}${C.white}${title.padEnd(width - 4)}${C.reset} ${C.cyan}${C.bold}║${C.reset}`);
  if (lines.length) {
    log(`${C.cyan}${C.bold}╠${"═".repeat(width - 2)}╣${C.reset}`);
    for (const line of lines) {
      const padding = " ".repeat(Math.max(0, width - stripAnsi(line).length - 3));
      log(`${C.cyan}${C.bold}║${C.reset} ${line}${padding}${C.cyan}${C.bold}║${C.reset}`);
    }
  }
  log(`${C.cyan}${C.bold}╚${"═".repeat(width - 2)}╝${C.reset}`);
}

function run(command, label, options = {}) {
  const { capture = true, cwd = ROOT } = options;
  process.stdout.write(`  ${C.cyan}⚡${C.reset} ${label.padEnd(38)} `);
  try {
    const output = execSync(command, {
      cwd,
      encoding: "utf8",
      stdio: capture ? "pipe" : "inherit",
      maxBuffer: MAX_BUFFER,
      env: { ...process.env, FORCE_COLOR: "0" },
    });
    console.log(`${C.green}✔ Done${C.reset}`);
    return { success: true, output: output || "" };
  } catch (error) {
    console.log(`${C.red}✖ Failed${C.reset}`);
    return {
      success: false,
      output: `${error.stdout || ""}${error.stderr || ""}`,
      error,
    };
  }
}

function parseTscOutput(output) {
  const diagnostics = [];
  const lines = String(output || "").split(/\r?\n/);
  const pattern = /^(.*?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.*)$/i;

  for (const line of lines) {
    const match = line.trim().match(pattern);
    if (match) {
      diagnostics.push({
        file: match[1],
        line: Number(match[2]),
        column: Number(match[3]),
        code: match[4].toUpperCase(),
        message: match[5],
        raw: line,
      });
      continue;
    }

    // Also catch compiler output variants which omit source coordinates.
    const generic = line.match(/error\s+(TS\d+):\s*(.*)$/i);
    if (generic) {
      diagnostics.push({ code: generic[1].toUpperCase(), message: generic[2], raw: line });
    }
  }

  return diagnostics;
}

function printDiagnostics(diagnostics, rawOutput) {
  if (!diagnostics.length) {
    log(`${C.red}TypeScript exited unsuccessfully but no structured diagnostic was parsed.${C.reset}`);
    if (rawOutput) console.log(rawOutput.trim());
    return;
  }

  log(`${C.red}${C.bold}TypeScript diagnostics (${diagnostics.length}):${C.reset}`);
  for (const diagnostic of diagnostics) {
    const location = diagnostic.file
      ? `${diagnostic.file}(${diagnostic.line},${diagnostic.column})`
      : "TypeScript";
    log(`  ${C.red}• ${location} ${diagnostic.code}: ${diagnostic.message}${C.reset}`);
  }
  if (rawOutput) {
    blank();
    log(`${C.dim}Full compiler output:${C.reset}`);
    console.log(rawOutput.trim());
  }
}

function blank() {
  console.log("");
}

function gitCommitAfterSuccessfulBuild() {
  try {
    execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: ROOT, stdio: "ignore" });
  } catch {
    log(`${C.yellow}⚠ Git repository not detected; build is valid, commit skipped.${C.reset}`);
    return;
  }

  try {
    execFileSync("git", ["add", "-A"], { cwd: ROOT, stdio: "ignore" });
    const hasChanges = (() => {
      try {
        execFileSync("git", ["diff", "--cached", "--quiet"], { cwd: ROOT, stdio: "ignore" });
        return false;
      } catch {
        return true;
      }
    })();

    if (!hasChanges) {
      log(`${C.dim}No staged changes; Git commit skipped.${C.reset}`);
      return;
    }

    execFileSync("git", ["commit", "-m", "chore: prepare MARGYN project for release"], {
      cwd: ROOT,
      stdio: "ignore",
    });
    log(`${C.green}✔ Changes committed after successful production build.${C.reset}`);
  } catch (error) {
    // A source-control identity or hook problem must not hide a successful app build.
    log(`${C.yellow}⚠ Build succeeded, but Git commit was skipped: ${error.message}${C.reset}`);
  }
}

function finish(startedAt, success, message) {
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  blank();
  drawBox("MARGYN · RELEASE RESULT", [
    `${success ? C.green : C.red}${C.bold}${message}${C.reset}`,
    `${C.dim}Finished in ${elapsed}s${C.reset}`,
  ]);
  blank();
  process.exitCode = success ? 0 : 1;
}

function main() {
  const startedAt = Date.now();
  process.chdir(ROOT);

  blank();
  drawBox("MARGYN · PRODUCTION RELEASE PIPELINE", [
    "  TypeScript validation is a hard gate.",
    "  Build and Git commit run only after all checks pass.",
  ]);
  blank();

  // 1. Validate the canonical package registry before touching build artifacts.
  // npm 12 blocks remote tarball specs by default; a mirror/registry-origin mismatch
  // can misclassify ordinary lockfile packages as remote. Keep the security gate on.
  const lockfileCheck = run(`"${process.execPath}" "${path.join(ROOT, "scripts", "check-lockfile-registry.js")}"`, "Validating npm lockfile registry");
  if (!lockfileCheck.success) {
    if (lockfileCheck.output) console.log(lockfileCheck.output.trim());
    finish(startedAt, false, "Release stopped: package registry configuration is invalid.");
    return;
  }

  // 2. Clean must succeed; otherwise subsequent checks may use stale artifacts.
  const clean = run("npm run clean", "Cleaning generated artifacts");
  if (!clean.success) {
    if (clean.output) console.log(clean.output.trim());
    finish(startedAt, false, "Release stopped: clean step failed.");
    return;
  }

  // 3. Use the project's locked TypeScript dependency directly; never let npx
  // silently download or prompt for another compiler version.
  const tscEntry = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
  if (!fs.existsSync(tscEntry)) {
    log(`${C.red}✖ Project TypeScript is not installed. Run npm ci, then retry the release.${C.reset}`);
    finish(startedAt, false, "Release stopped: TypeScript compiler is missing.");
    return;
  }

  const tsc = run(`"${process.execPath}" "${tscEntry}" --noEmit --pretty false`, "TypeScript + TSX type check");
  const diagnostics = parseTscOutput(tsc.output);
  if (!tsc.success || diagnostics.length > 0) {
    printDiagnostics(diagnostics, tsc.output);
    log(`${C.red}${C.bold}Build was NOT started. No Git commit was created.${C.reset}`);
    finish(startedAt, false, `Release stopped: ${diagnostics.length || "unparsed"} TypeScript error(s).`);
    return;
  }
  log(`${C.green}${C.bold}✔ TypeScript + TSX: 0 errors.${C.reset}`);
  blank();

  // 4. Source statistics are informational, not a release gate.
  const count = run("npm run count", "Counting source lines", { capture: false });
  if (!count.success) log(`${C.yellow}⚠ Source counting failed; continuing because it is informational.${C.reset}`);
  blank();

  // 5. Production Next.js + Electron build.
  log(`${C.bold}Building the Windows desktop application...${C.reset}`);
  log(`${C.dim}Live build output follows (Next.js + electron-builder).${C.reset}`);
  blank();
  // Stream the long build to the terminal so the user sees progress.
  // capture:false → stdio inherit; do not buffer multi-minute NSIS output.
  const build = run("npm run electron:build:win", "Next.js + electron-builder", { capture: false });
  if (!build.success) {
    blank();
    log(`${C.red}${C.bold}Production build failed. Git commit was skipped.${C.reset}`);
    log(`${C.yellow}If the terminal scrolled past the error, re-run: npm run electron:build:win${C.reset}`);
    finish(startedAt, false, "Release failed during production build.");
    return;
  }

  // 6. Commit only after the complete installer build has succeeded.
  gitCommitAfterSuccessfulBuild();
  finish(startedAt, true, "Windows production build completed successfully.");
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`${C.red}${C.bold}Release pipeline crashed:${C.reset}`, error);
    process.exitCode = 1;
  }
}

module.exports = { parseTscOutput };
