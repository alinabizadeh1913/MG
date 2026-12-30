#!/usr/bin/env node
"use strict";

/**
 * Ensure the exact Electron package version has its platform binary installed.
 * Electron v41+ downloads lazily on first launch; this moves that step into a
 * deterministic, mirror-aware preflight so Electron never falls back to GitHub.
 */
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const {
  getElectronMirrorConfig,
  getPinnedElectronChecksum,
  getElectronFallbackUrls,
  isValidSha256,
  resolveElectronBinary,
  isElectronRuntimeReady,
} = require("./electron-bootstrap-utils");

const ROOT = path.resolve(__dirname, "..");
const ELECTRON_DIR = path.join(ROOT, "node_modules", "electron");

/** Remove a known-bad placeholder that breaks electron-builder ASAR integrity. */
function removeBogusElectronAsar() {
  const bogus = path.join(ELECTRON_DIR, "dist", "resources", "electron.asar");
  try {
    if (!fs.existsSync(bogus)) return;
    const st = fs.statSync(bogus);
    // Real Electron does not ship resources/electron.asar. Any tiny/empty file here is a leftover.
    if (st.size < 64) {
      fs.unlinkSync(bogus);
      console.log("[MARGYN Electron] Removed invalid placeholder resources/electron.asar");
    }
  } catch {
    /* ignore */
  }
}


function fail(message, code = 1) {
  console.error(`\n[MARGYN Electron] ${message}\n`);
  process.exitCode = code;
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
}

function quotePowerShell(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest("hex");
}

function downloadAndInstallWindowsFallback({ electronDir, version, config, platform, arch }) {
  if (platform !== "win32" || arch !== "x64") {
    return { ok: false, message: "The curl.exe fallback is currently pinned for Windows x64 only." };
  }

  const expected = getPinnedElectronChecksum(version, platform, arch);
  if (!isValidSha256(expected)) {
    return { ok: false, message: `No independently pinned SHA-256 is available for Electron ${version} (${platform}-${arch}).` };
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `margyn-electron-${version}-`));
  const archivePath = path.join(workDir, config.fileName);
  const extractDir = path.join(workDir, "extracted");
  const distPath = path.join(electronDir, "dist");

  try {
    fs.mkdirSync(extractDir, { recursive: true });
    console.log("[MARGYN Electron] Switching to Windows system downloader (curl.exe).\n[MARGYN Electron] The archive will be SHA-256 verified before extraction.");

    let actual = "";
    const downloadErrors = [];
    const sourceUrls = getElectronFallbackUrls(config, version, platform, arch);
    let verified = false;

    for (const sourceUrl of sourceUrls) {
      fs.rmSync(archivePath, { force: true });
      console.log(`[MARGYN Electron] Downloading from ${sourceUrl}`);
      const curlArgs = [
        "--fail",
        "--location",
        "--show-error",
        "--progress-bar",
        "--retry", "5",
        "--retry-connrefused",
        "--retry-delay", "2",
        "--connect-timeout", "30",
        "--max-time", "900",
        "--output", archivePath,
        sourceUrl,
      ];
      const curl = run(process.env.MARGYN_CURL_BIN || "curl.exe", curlArgs, { stdio: "inherit" });
      if (curl.error) {
        downloadErrors.push(`${sourceUrl}: ${curl.error.message}`);
        if (curl.error.code === "ENOENT") break;
        continue;
      }
      if (curl.status !== 0) {
        downloadErrors.push(`${sourceUrl}: curl.exe exit ${curl.status ?? "unknown"}`);
        continue;
      }

      const archiveStat = fs.statSync(archivePath);
      if (!archiveStat.isFile() || archiveStat.size < 50 * 1024 * 1024) {
        downloadErrors.push(`${sourceUrl}: archive was unexpectedly small (${archiveStat.size} bytes)`);
        continue;
      }

      actual = sha256File(archivePath);
      if (actual.toLowerCase() !== expected.toLowerCase()) {
        downloadErrors.push(`${sourceUrl}: SHA-256 mismatch (${actual})`);
        continue;
      }

      verified = true;
      break;
    }

    if (!verified) {
      return { ok: false, message: `No Electron mirror produced a valid archive. Expected SHA-256 ${expected}. ${downloadErrors.join("; ")}` };
    }
    console.log(`[MARGYN Electron] SHA-256 verified: ${actual}`);

    const extractCommand = `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; Expand-Archive -LiteralPath ${quotePowerShell(archivePath)} -DestinationPath ${quotePowerShell(extractDir)} -Force`;
    let extractor = run(process.env.MARGYN_POWERSHELL_BIN || "powershell.exe", [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", extractCommand,
    ], { stdio: "inherit" });
    if (extractor.error && !process.env.MARGYN_POWERSHELL_BIN) {
      extractor = run("pwsh.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", extractCommand], { stdio: "inherit" });
    }
    if (extractor.error) {
      return { ok: false, message: `Could not start PowerShell ZIP extraction: ${extractor.error.message}` };
    }
    if (extractor.status !== 0) {
      return { ok: false, message: `PowerShell ZIP extraction failed with exit code ${extractor.status ?? "unknown"}.` };
    }

    const extractedBinary = path.join(extractDir, "electron.exe");
    const extractedAsar = path.join(extractDir, "resources", "electron.asar");
    if (!fs.existsSync(extractedBinary) || !fs.existsSync(extractedAsar)) {
      return { ok: false, message: "The verified ZIP did not contain the expected electron.exe and resources/electron.asar files." };
    }

    const stagedDist = path.join(electronDir, `.margyn-dist-${process.pid}`);
    fs.rmSync(stagedDist, { recursive: true, force: true });
    fs.renameSync(extractDir, stagedDist);
    fs.rmSync(distPath, { recursive: true, force: true });
    fs.renameSync(stagedDist, distPath);
    fs.writeFileSync(path.join(electronDir, "path.txt"), "dist/electron.exe\n", "utf8");

    const installedBinary = resolveElectronBinary(electronDir, platform);
    if (!installedBinary) {
      return { ok: false, message: "Extraction completed but Electron's executable path could not be resolved." };
    }

    return { ok: true, binary: installedBinary };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function formatInstallerFailure(result) {
  const parts = [];
  if (result.error) parts.push(result.error.message);
  if (result.stderr) parts.push(String(result.stderr).trim());
  if (result.stdout) parts.push(String(result.stdout).trim());
  return parts.filter(Boolean).join("\n").slice(-5000) || `exit ${result.status ?? "unknown"}`;
}

function main() {
  removeBogusElectronAsar();
  const packageJsonPath = path.join(ELECTRON_DIR, "package.json");
  if (!fs.existsSync(packageJsonPath)) {
    fail("The locked Electron npm package is missing. Run npm ci first.");
    return;
  }

  const electronPackage = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  const version = String(electronPackage.version || "").trim();
  if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) {
    fail(`Could not determine a valid installed Electron version (received: ${version || "empty"}).`);
    return;
  }

  const platform = process.env.ELECTRON_INSTALL_PLATFORM || process.platform;
  const arch = process.env.ELECTRON_INSTALL_ARCH || process.arch;
  const config = getElectronMirrorConfig(version, process.env, platform, arch);
  const cachedBinary = isElectronRuntimeReady(ELECTRON_DIR, platform)
    ? resolveElectronBinary(ELECTRON_DIR, platform)
    : null;
  if (cachedBinary) {
    console.log(`[MARGYN Electron] Electron ${version} is already installed and cached.`);
    console.log(`[MARGYN Electron] Binary: ${cachedBinary}`);
    return;
  }

  const installer = path.join(ELECTRON_DIR, "install.js");
  if (!fs.existsSync(installer)) {
    fail(`Electron ${version} has no install.js entry. Reinstall the locked Electron package with npm ci.`);
    return;
  }

  const env = {
    ...process.env,
    ELECTRON_MIRROR: config.mirror,
    ELECTRON_CUSTOM_DIR: config.customDir,
    ELECTRON_INSTALL_PLATFORM: platform,
    ELECTRON_INSTALL_ARCH: arch,
  };

  console.log(`[MARGYN Electron] Installing Electron ${version} for ${platform}-${arch}.`);
  console.log(`[MARGYN Electron] Source: ${config.url}`);
  console.log("[MARGYN Electron] The downloaded archive is verified using Electron's embedded release checksum.");

  const result = spawnSync(process.execPath, [installer], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });

  if (!result.error && result.status === 0) {
    const installedBinary = isElectronRuntimeReady(ELECTRON_DIR, platform)
      ? resolveElectronBinary(ELECTRON_DIR, platform)
      : null;
    if (installedBinary) {
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
      console.log(`[MARGYN Electron] Electron ${version} installed successfully.`);
      console.log(`[MARGYN Electron] Binary: ${installedBinary}`);
      return;
    }
  }

  const nativeFailure = formatInstallerFailure(result);
  console.warn(`[MARGYN Electron] Electron's built-in downloader failed.
[MARGYN Electron] Details: ${nativeFailure.split("\n").slice(0, 3).join(" | ")}`);
  const fallback = downloadAndInstallWindowsFallback({ electronDir: ELECTRON_DIR, version, config, platform, arch });
  if (!fallback.ok) {
    fail(`Electron ${version} binary installation failed.
Built-in downloader: ${nativeFailure}
Windows fallback: ${fallback.message}
The binary was not installed. Check connectivity to ${config.url} and retry npm run electron:install.`);
    return;
  }

  console.log(`[MARGYN Electron] Electron ${version} installed successfully via verified Windows fallback.`);
  console.log(`[MARGYN Electron] Binary: ${fallback.binary}`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

module.exports = {
  main,
  downloadAndInstallWindowsFallback,
  sha256File,
};
