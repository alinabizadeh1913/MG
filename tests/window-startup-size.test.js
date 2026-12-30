"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { getMainWindowSize } = require("../electron/windowConfig");
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("main window dimensions adapt to large, medium, and compact display work areas", () => {
  assert.deepEqual(getMainWindowSize({ width: 2560, height: 1440 }), {
    width: 1600, height: 1000, minWidth: 1024, minHeight: 680,
  });
  assert.deepEqual(getMainWindowSize({ width: 1366, height: 768 }), {
    width: 1366, height: 768, minWidth: 1024, minHeight: 680,
  });
  assert.deepEqual(getMainWindowSize({ width: 1024, height: 600 }), {
    width: 1024, height: 600, minWidth: 1024, minHeight: 600,
  });
  assert.deepEqual(getMainWindowSize({ width: 800, height: 520 }), {
    width: 800, height: 520, minWidth: 800, minHeight: 520,
  });
});

test("invalid display metrics safely fall back to a normal desktop size", () => {
  assert.deepEqual(getMainWindowSize({ width: 0, height: NaN }), {
    width: 1600, height: 1000, minWidth: 1024, minHeight: 680,
  });
});

test("Electron reads the primary display work area and maximizes after ready-to-show", () => {
  const main = read("electron/main.js");
  assert.match(main, /screen\.getPrimaryDisplay\(\)\?\.workAreaSize/);
  assert.match(main, /getMainWindowSize\(workArea\)/);
  assert.doesNotMatch(main, /minWidth:\s*1440|minHeight:\s*900/);
  assert.doesNotMatch(main, /mainWindow\.maximize\(\);\s*restrictPermissions/);
  assert.match(main, /mainWindow\.once\("ready-to-show",\s*\(\)\s*=>\s*\{[\s\S]*?mainWindow\.maximize\(\);[\s\S]*?mainWindow\.show\(\);/);
});
