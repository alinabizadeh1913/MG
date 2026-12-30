"use strict";

/** Safe access to MARGYN's private, app-managed document cache. */
function createManagedLibrary({ fs, path, getLibraryPath } = {}) {
  if (!fs || !fs.promises || !path || typeof getLibraryPath !== "function") {
    throw new TypeError("fs, path and getLibraryPath are required");
  }

  function rootPath() {
    return path.resolve(getLibraryPath());
  }

  function resolveManagedFile(filePath) {
    const root = rootPath();
    const target = path.resolve(String(filePath || ""));
    const relative = path.relative(root, target);
    if (!relative || relative === "." || path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
      throw new Error("The requested file is outside the managed MARGYN library.");
    }
    return target;
  }

  async function assertManagedRoot() {
    try {
      const stat = await fs.promises.lstat(rootPath());
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error("The managed MARGYN library root is not a regular directory. Cleanup was refused.");
      }
      return true;
    } catch (error) {
      if (error && error.code === "ENOENT") return false;
      throw error;
    }
  }

  async function stats() {
    const result = { files: 0, bytes: 0 };
    if (!await assertManagedRoot()) return result;
    try {
      const entries = await fs.promises.readdir(rootPath(), { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        try {
          const stat = await fs.promises.lstat(path.join(rootPath(), entry.name));
          if (!stat.isFile() || stat.isSymbolicLink()) continue;
          result.files += 1;
          result.bytes += stat.size;
        } catch { /* an item removed during inspection is not counted */ }
      }
    } catch (error) {
      if (!error || error.code !== "ENOENT") throw error;
    }
    return result;
  }

  async function deleteFile(filePath) {
    const target = resolveManagedFile(filePath);
    if (!await assertManagedRoot()) return true;
    try {
      const stat = await fs.promises.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Only regular files in the MARGYN library can be deleted.");
      await fs.promises.unlink(target);
      return true;
    } catch (error) {
      if (error && error.code === "ENOENT") return true;
      throw error;
    }
  }

  async function clear() {
    const result = { deletedFiles: 0, deletedBytes: 0, failedFiles: 0 };
    if (!await assertManagedRoot()) return result;
    try {
      const entries = await fs.promises.readdir(rootPath(), { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const target = path.join(rootPath(), entry.name);
        try {
          const stat = await fs.promises.lstat(target);
          if (!stat.isFile() || stat.isSymbolicLink()) continue;
          await fs.promises.unlink(target);
          result.deletedFiles += 1;
          result.deletedBytes += stat.size;
        } catch (error) {
          if (!error || error.code !== "ENOENT") result.failedFiles += 1;
        }
      }
    } catch (error) {
      if (!error || error.code !== "ENOENT") throw error;
    }
    return result;
  }

  return Object.freeze({ stats, deleteFile, clear });
}

module.exports = { createManagedLibrary };
