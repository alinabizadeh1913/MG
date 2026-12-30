"use strict";

const fsDefault = require("fs");
const pathDefault = require("path");
const crypto = require("crypto");

const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "binary");
const MAX_DATABASE_BYTES = 512 * 1024 * 1024;

function isSqliteDatabase(bytes) {
  return Buffer.isBuffer(bytes) && bytes.length >= 100 && bytes.subarray(0, 16).equals(SQLITE_HEADER);
}

function createCoreDbStore({ userDataDir, fs = fsDefault, path = pathDefault, now = () => Date.now() } = {}) {
  if (!userDataDir) throw new TypeError("userDataDir is required");
  const file = path.join(userDataDir, "margyn.db");
  const backupFile = `${file}.bak`;

  function read(target) {
    try {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`Refusing to read a non-regular MARGYN database file: ${target}`);
      }
      if (stat.size > MAX_DATABASE_BYTES) {
        throw new Error(`The MARGYN database exceeds the supported ${MAX_DATABASE_BYTES} byte limit: ${target}`);
      }
      return fs.readFileSync(target);
    } catch (error) {
      if (error && error.code === "ENOENT") return null;
      throw error;
    }
  }

  function replaceFile(tempFile, target, fallbackBytes = null) {
    try {
      fs.renameSync(tempFile, target);
      return;
    } catch (firstError) {
      if (!fs.existsSync(target)) throw firstError;
      // Some Windows file watchers temporarily lock the destination. Preserve
      // a copy before replacement and restore it if the second rename fails.
      const old = fallbackBytes ? Buffer.from(fallbackBytes) : null;
      fs.unlinkSync(target);
      try {
        fs.renameSync(tempFile, target);
      } catch (secondError) {
        if (old) {
          const restoreTemp = `${target}.restore-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
          try {
            fs.writeFileSync(restoreTemp, old, { flag: "wx", mode: 0o600 });
            fs.renameSync(restoreTemp, target);
          } catch {
            try { fs.unlinkSync(restoreTemp); } catch {}
          }
        }
        throw secondError;
      }
    }
  }

  function writeAtomic(target, bytes, fallbackBytes = null) {
    const tempFile = `${target}.tmp-${process.pid}-${crypto.randomBytes(5).toString("hex")}`;
    const fd = fs.openSync(tempFile, "wx", 0o600);
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try { replaceFile(tempFile, target, fallbackBytes); }
    catch (error) { try { fs.unlinkSync(tempFile); } catch {} throw error; }
  }

  return Object.freeze({
    file,
    backupFile,
    load() {
      const bytes = read(file);
      if (bytes) return bytes;
      // A crash during replacement can leave only the backup. Returning null
      // here would start an empty database over the user's data.
      const backup = read(backupFile);
      return isSqliteDatabase(backup) ? backup : null;
    },
    loadBackup() {
      const bytes = read(backupFile);
      return isSqliteDatabase(bytes) ? bytes : null;
    },
    save(input) {
      const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
      if (!isSqliteDatabase(bytes)) throw new Error("Refusing to save an invalid SQLite database.");
      if (bytes.length > MAX_DATABASE_BYTES) throw new Error("The database exceeds the supported size limit.");
      fs.mkdirSync(userDataDir, { recursive: true });

      const current = read(file);
      let backedUp = false;
      if (current) {
        try {
          const previousBackup = read(backupFile);
          writeAtomic(backupFile, current, previousBackup);
          backedUp = true;
        } catch (error) {
          // Backup is best-effort; do not make a normal user save fail solely
          // because an antivirus/indexer temporarily holds the .bak file.
        }
      }
      writeAtomic(file, bytes, current);
      return { bytes: bytes.length, backedUp };
    },
    quarantineCurrent() {
      if (!fs.existsSync(file)) return null;
      const target = `${file}.corrupt-${now()}`;
      fs.renameSync(file, target);
      return target;
    },
  });
}

module.exports = { createCoreDbStore, isSqliteDatabase, SQLITE_HEADER, MAX_DATABASE_BYTES };
