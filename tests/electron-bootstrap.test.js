"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const {
  getElectronMirrorConfig,
  getPinnedElectronChecksum,
  getElectronFallbackUrls,
  isValidSha256,
  artifactFileName,
  getElectronBinaryPath,
  resolveElectronBinary,
  isElectronRuntimeReady,
} = require("../scripts/electron-bootstrap-utils");
const { sha256File } = require("../scripts/ensure-electron");
const root = path.join(__dirname, "..");

test("Electron mirror resolves the exact Windows x64 artifact on Huawei Cloud", () => {
  const config = getElectronMirrorConfig("44.4.3", {}, "win32", "x64");
  assert.equal(config.url, "https://repo.huaweicloud.com/electron/44.4.3/electron-v44.4.3-win32-x64.zip");
  assert.equal(artifactFileName("44.4.3", "win32", "x64"), "electron-v44.4.3-win32-x64.zip");
});

test("Electron mirror config supports an explicit operator override without changing the version", () => {
  const config = getElectronMirrorConfig("44.4.3", {
    ELECTRON_MIRROR: "https://mirror.example/electron/",
    ELECTRON_CUSTOM_DIR: "v{{ version }}",
  }, "win32", "x64");
  assert.equal(config.url, "https://mirror.example/electron/v44.4.3/electron-v44.4.3-win32-x64.zip");
});

test("Electron binary resolver checks the unpacked platform binary and package path pointer", () => {
  const temp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "margyn-electron-test-"));
  try {
    const dist = path.join(temp, "dist");
    fs.mkdirSync(dist, { recursive: true });
    const binary = path.join(dist, "electron.exe");
    fs.writeFileSync(binary, "binary-placeholder");
    assert.equal(getElectronBinaryPath(temp, "win32"), binary);
    assert.equal(resolveElectronBinary(temp, "win32"), binary);
    assert.equal(isElectronRuntimeReady(temp, "win32"), false);
    fs.mkdirSync(path.join(dist, "resources"), { recursive: true });
    fs.writeFileSync(path.join(dist, "resources", "electron.asar"), "asar-placeholder");
    assert.equal(isElectronRuntimeReady(temp, "win32"), true);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("Electron dev launcher and all Windows build scripts bootstrap the pinned binary before launch", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.match(pkg.scripts["electron:dev"], /run-electron-dev\.js/);
  assert.match(pkg.scripts["electron:build:win"], /ensure-electron\.js/);
  assert.match(pkg.scripts["electron:build:mac"], /ensure-electron\.js/);
  assert.match(pkg.scripts["electron:build:all"], /ensure-electron\.js/);
  const builder = fs.readFileSync(path.join(root, "electron-builder.yml"), "utf8");
  assert.match(builder, /electronDist: node_modules\/electron\/dist/);
  const installer = fs.readFileSync(path.join(root, "scripts", "ensure-electron.js"), "utf8");
  assert.match(installer, /ELECTRON_MIRROR: config\.mirror/);
  assert.match(installer, /ELECTRON_CUSTOM_DIR: config\.customDir/);
});


test("Electron bootstrap installs from the configured mirror before dev startup", () => {
  const temp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "margyn-electron-bootstrap-run-"));
  try {
    const scriptsDir = path.join(temp, "scripts");
    const electronDir = path.join(temp, "node_modules", "electron");
    fs.mkdirSync(scriptsDir, { recursive: true });
    fs.mkdirSync(electronDir, { recursive: true });
    fs.copyFileSync(path.join(root, "scripts", "ensure-electron.js"), path.join(scriptsDir, "ensure-electron.js"));
    fs.copyFileSync(path.join(root, "scripts", "electron-bootstrap-utils.js"), path.join(scriptsDir, "electron-bootstrap-utils.js"));
    fs.writeFileSync(path.join(electronDir, "package.json"), JSON.stringify({ version: "44.4.3" }));
    fs.writeFileSync(path.join(electronDir, "install.js"), [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "if (process.env.ELECTRON_MIRROR !== 'https://repo.huaweicloud.com/electron/') process.exit(21);",
      "if (process.env.ELECTRON_CUSTOM_DIR !== '{{ version }}') process.exit(22);",
      "if (process.argv.length !== 2) process.exit(23);",
      "const dist = path.join(__dirname, 'dist');",
      "fs.mkdirSync(path.join(dist, 'resources'), { recursive: true });",
      "fs.writeFileSync(path.join(dist, 'electron.exe'), 'verified-test-binary');",
      "fs.writeFileSync(path.join(dist, 'resources', 'electron.asar'), 'verified-test-asar');",
    ].join("\n"));
    const result = spawnSync(process.execPath, [path.join(scriptsDir, "ensure-electron.js")], {
      cwd: temp,
      encoding: "utf8",
      env: { ...process.env, ELECTRON_MIRROR: "", ELECTRON_CUSTOM_DIR: "", ELECTRON_INSTALL_PLATFORM: "win32", ELECTRON_INSTALL_ARCH: "x64" },
    });
    assert.equal(result.status, 0, `${result.stdout || ""}\n${result.stderr || ""}`);
    assert.equal(fs.readFileSync(path.join(electronDir, "dist", "electron.exe"), "utf8"), "verified-test-binary");
    assert.match(result.stdout, /Electron 44\.4\.3 installed successfully/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("electron:dev prepares the pinned runtime before starting Next.js", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const command = pkg.scripts["electron:dev"];
  assert.match(command, /^node scripts\/ensure-electron\.js && node scripts\/copy-wasm\.js && node scripts\/copy-pdf-worker\.js && concurrently/);
  assert.ok(command.indexOf("ensure-electron.js") < command.indexOf("npm run dev"));
});


test("Electron Windows x64 fallback uses the pinned official release checksum", () => {
  const checksum = getPinnedElectronChecksum("44.4.3", "win32", "x64");
  assert.equal(checksum, "790a355b684d5c7cc8dc3cdd8c4cca7c4b2d054685427c7554a956879a82e70b");
  assert.equal(isValidSha256(checksum), true);
  assert.equal(getPinnedElectronChecksum("44.4.3", "win32", "arm64"), null);
  assert.equal(isValidSha256("not-a-checksum"), false);
});

test("Electron archive SHA-256 helper matches known SHA-256 test vector", () => {
  const temp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "margyn-electron-sha-"));
  try {
    const file = path.join(temp, "payload.bin");
    fs.writeFileSync(file, "abc");
    assert.equal(sha256File(file), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("Electron installer has a checksum-verified curl/PowerShell fallback for Node fetch failures", () => {
  const installer = fs.readFileSync(path.join(root, "scripts", "ensure-electron.js"), "utf8");
  assert.match(installer, /downloadAndInstallWindowsFallback/);
  assert.match(installer, /curl\.exe/);
  assert.match(installer, /--retry-connrefused/);
  assert.match(installer, /sha256File\(archivePath\)/);
  assert.match(installer, /actual\.toLowerCase\(\) !== expected\.toLowerCase\(\)/);
  assert.match(installer, /Expand-Archive/);
  assert.match(installer, /resources.*electron\.asar/);
  assert.match(installer, /path\.txt/);
  assert.match(installer, /isElectronRuntimeReady/);
});

test("project npmrc no longer declares obsolete electron_mirror keys", () => {
  const npmrc = fs.readFileSync(path.join(root, ".npmrc"), "utf8");
  assert.match(npmrc, /^registry=https:\/\/registry\.npmjs\.org\/$/m);
  assert.doesNotMatch(npmrc, /^electron_(mirror|custom_dir)=/m);
});


test("Electron Windows fallback has a second documented mirror with the same exact artifact path", () => {
  const config = getElectronMirrorConfig("44.4.3", {}, "win32", "x64");
  assert.deepEqual(getElectronFallbackUrls(config, "44.4.3", "win32", "x64"), [
    "https://repo.huaweicloud.com/electron/44.4.3/electron-v44.4.3-win32-x64.zip",
    "https://npmmirror.com/mirrors/electron/44.4.3/electron-v44.4.3-win32-x64.zip",
  ]);
});
