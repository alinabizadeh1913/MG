"use strict";

const path = require("node:path");

const DEFAULT_ELECTRON_MIRROR = "https://repo.huaweicloud.com/electron/";
const DEFAULT_ELECTRON_CUSTOM_DIR = "{{ version }}";

// Release checksums are pinned independently of the mirror. Add a new entry
// only from Electron's official SHASUMS256.txt / release metadata.
const PINNED_ELECTRON_SHA256 = Object.freeze({
  "44.4.3": Object.freeze({
    "win32-x64": "790a355b684d5c7cc8dc3cdd8c4cca7c4b2d054685427c7554a956879a82e70b",
  }),
});

function cleanBaseUrl(value) {
  return `${String(value || DEFAULT_ELECTRON_MIRROR).trim().replace(/\/+$/, "")}/`;
}

function artifactFileName(version, platform, arch) {
  return `electron-v${version}-${platform}-${arch}.zip`;
}

function getElectronMirrorConfig(version, env = process.env, platform = process.platform, arch = process.env.ELECTRON_INSTALL_ARCH || process.arch) {
  const mirror = cleanBaseUrl(env.ELECTRON_MIRROR || env.npm_config_electron_mirror || DEFAULT_ELECTRON_MIRROR);
  const customDir = String(env.ELECTRON_CUSTOM_DIR || env.npm_config_electron_custom_dir || DEFAULT_ELECTRON_CUSTOM_DIR);
  const resolvedDir = customDir.replace(/\{\{\s*version\s*\}\}/g, String(version));
  const fileName = artifactFileName(version, platform, arch);
  const url = `${mirror}${resolvedDir.replace(/^\/+|\/+$/g, "")}/${fileName}`;
  return { mirror, customDir, resolvedDir, fileName, url, platform, arch };
}

function getPinnedElectronChecksum(version, platform = process.platform, arch = process.arch) {
  return PINNED_ELECTRON_SHA256[String(version)]?.[`${platform}-${arch}`] || null;
}

function getElectronFallbackUrls(config, version, platform = config.platform, arch = config.arch) {
  const urls = [config.url];
  if (platform === "win32" && arch === "x64") {
    const alternative = `https://npmmirror.com/mirrors/electron/${version}/${artifactFileName(version, platform, arch)}`;
    if (!urls.includes(alternative)) urls.push(alternative);
  }
  return urls;
}

function isValidSha256(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}

function getElectronBinaryPath(electronPackageDir, platform = process.platform) {
  const dist = path.join(electronPackageDir, "dist");
  if (platform === "win32") return path.join(dist, "electron.exe");
  if (platform === "darwin" || platform === "mas") return path.join(dist, "Electron.app", "Contents", "MacOS", "Electron");
  return path.join(dist, "electron");
}

function resolveElectronBinary(electronPackageDir, platform = process.platform) {
  const direct = getElectronBinaryPath(electronPackageDir, platform);
  const fs = require("node:fs");
  if (fs.existsSync(direct)) return direct;
  const pointer = path.join(electronPackageDir, "path.txt");
  if (fs.existsSync(pointer)) {
    const relative = fs.readFileSync(pointer, "utf8").trim();
    if (relative) {
      const pointed = path.resolve(electronPackageDir, relative);
      if (fs.existsSync(pointed)) return pointed;
    }
  }
  return null;
}

function isElectronRuntimeReady(electronPackageDir, platform = process.platform) {
  const fs = require("node:fs");
  const binary = resolveElectronBinary(electronPackageDir, platform);
  if (!binary) return false;
  // On Windows, a valid Electron unpack has electron.exe + resources (default_app.asar).
  // Do NOT require resources/electron.asar — stock Electron does not ship that file;
  // an empty placeholder there breaks electron-builder ASAR integrity ("Unable to read header size").
  if (platform === "win32") {
    const resources = path.join(electronPackageDir, "dist", "resources");
    const defaultApp = path.join(resources, "default_app.asar");
    return fs.existsSync(resources) && (fs.existsSync(defaultApp) || fs.readdirSync(resources).length > 0);
  }
  return true;
}

module.exports = {
  DEFAULT_ELECTRON_MIRROR,
  DEFAULT_ELECTRON_CUSTOM_DIR,
  PINNED_ELECTRON_SHA256,
  getPinnedElectronChecksum,
  getElectronFallbackUrls,
  isValidSha256,
  artifactFileName,
  getElectronMirrorConfig,
  getElectronBinaryPath,
  resolveElectronBinary,
  isElectronRuntimeReady,
};
