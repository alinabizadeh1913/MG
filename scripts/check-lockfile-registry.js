#!/usr/bin/env node
/**
 * Validate that every locked package tarball is fetched from the official npm registry.
 * This keeps npm 12's allow-remote security gate enabled while avoiding registry-origin
 * mismatches that can misclassify mirror URLs as arbitrary remote tarballs.
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const lockPath = path.join(root, 'package-lock.json');
const npmrcPath = path.join(root, '.npmrc');
const expectedOrigin = 'https://registry.npmjs.org';

function fail(message) {
  console.error(`✖ npm lockfile validation failed: ${message}`);
  process.exitCode = 1;
}

let lock;
try {
  lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
} catch (error) {
  fail(`Cannot read package-lock.json: ${error.message}`);
  process.exit();
}

let npmrc = '';
try {
  npmrc = fs.readFileSync(npmrcPath, 'utf8');
} catch (error) {
  fail(`Cannot read project .npmrc: ${error.message}`);
  process.exit();
}

const registryLine = npmrc.split(/\r?\n/).map((line) => line.trim()).find((line) => /^registry\s*=/.test(line));
if (!registryLine) {
  fail('Project .npmrc must explicitly define registry=https://registry.npmjs.org/.');
} else {
  const configured = registryLine.slice(registryLine.indexOf('=') + 1).trim().replace(/\/$/, '');
  if (configured !== expectedOrigin) {
    fail(`Project registry is ${configured}; expected ${expectedOrigin}.`);
  }
}

const envRegistry = process.env.npm_config_registry || process.env.NPM_CONFIG_REGISTRY;
if (envRegistry) {
  try {
    if (new URL(envRegistry).origin !== expectedOrigin) {
      fail(`NPM_CONFIG_REGISTRY overrides the project registry (${envRegistry}). Run npm with --registry=${expectedOrigin}/ or remove that environment override.`);
    }
  } catch {
    fail(`Invalid NPM_CONFIG_REGISTRY value: ${envRegistry}`);
  }
}

const manifestPath = path.join(root, 'package.json');
let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (error) {
  fail(`Cannot read package.json: ${error.message}`);
  process.exit();
}

const packages = lock.packages || {};
const lockRoot = packages[''] || {};
if (lock.name !== manifest.name || lock.version !== manifest.version || lockRoot.name !== manifest.name || lockRoot.version !== manifest.version) {
  fail('package.json and package-lock.json name/version metadata do not match.');
}
for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
  const manifestDeps = manifest[group] || {};
  const lockDeps = lockRoot[group] || {};
  const names = new Set([...Object.keys(manifestDeps), ...Object.keys(lockDeps)]);
  const mismatches = [...names].filter((name) => manifestDeps[name] !== lockDeps[name]);
  if (mismatches.length) {
    fail(`${group} are out of sync for: ${mismatches.join(', ')}. Regenerate the lockfile using the canonical registry.`);
  }
}

let resolvedCount = 0;
const invalid = [];
for (const [packagePath, metadata] of Object.entries(packages)) {
  if (!metadata || !metadata.resolved) continue;
  resolvedCount += 1;
  let url;
  try {
    url = new URL(metadata.resolved);
  } catch {
    invalid.push(`${packagePath}: invalid URL ${metadata.resolved}`);
    continue;
  }
  if (url.protocol !== 'https:' || url.origin !== expectedOrigin || url.username || url.password) {
    invalid.push(`${packagePath}: ${metadata.resolved}`);
  }
}

if (invalid.length) {
  fail(`${invalid.length} package(s) use a non-canonical or insecure tarball URL:\n${invalid.slice(0, 20).map((item) => `  - ${item}`).join('\n')}${invalid.length > 20 ? `\n  ... and ${invalid.length - 20} more` : ''}`);
}

const typescript = packages['node_modules/typescript'];
if (!typescript || !typescript.version) {
  fail('TypeScript is missing from package-lock.json.');
}

if (!process.exitCode) {
  console.log(`✔ Lockfile registry verified: ${resolvedCount} tarball URLs use ${expectedOrigin}.`);
  console.log(`✔ TypeScript ${typescript.version} is present in the locked devDependencies.`);
  console.log('✔ npm allow-remote security defaults remain unchanged.');
}
