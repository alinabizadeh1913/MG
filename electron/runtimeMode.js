"use strict";

/**
 * A packaged Electron application must never enter development-server mode
 * merely because NODE_ENV is set in the launching user's environment.
 */
function isDevelopmentRuntime(app, env = process.env) {
  return Boolean(app && app.isPackaged === false && env && env.NODE_ENV === "development");
}

module.exports = { isDevelopmentRuntime };
