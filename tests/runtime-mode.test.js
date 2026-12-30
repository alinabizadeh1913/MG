"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isDevelopmentRuntime } = require("../electron/runtimeMode");

test("only an unpackaged Electron process with NODE_ENV=development uses the dev server/profile", () => {
  assert.equal(isDevelopmentRuntime({ isPackaged: false }, { NODE_ENV: "development" }), true);
  assert.equal(isDevelopmentRuntime({ isPackaged: false }, { NODE_ENV: "production" }), false);
  assert.equal(isDevelopmentRuntime({ isPackaged: true }, { NODE_ENV: "development" }), false);
  assert.equal(isDevelopmentRuntime({ isPackaged: true }, {}), false);
});
