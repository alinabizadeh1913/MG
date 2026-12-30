"use strict";
/**
 * File persistence for the INDEPENDENT AI database (margyn_ai.db).
 * The SQL itself runs in the renderer (sql.js, like MARGYN's core DB); this module only
 * owns the bytes on disk: atomic writes, rolling backups and corruption recovery.
 * It never touches MARGYN's core database file.
 */
const fsDefault = require("fs");
const pathDefault = require("path");
const { atomicWrite } = require("../projectFileStore");

const MAGIC = Buffer.from("SQLite format 3\0", "binary");
const MAX_BYTES = 512 * 1024 * 1024;
const BAK_EVERY_MS = 5 * 60 * 1000;
const KEEP_BACKUPS = 5;

const validHeader = (b) => Buffer.isBuffer(b) && b.length >= 100 && b.subarray(0, 16).equals(MAGIC);

function createAiDbStore({ userDataDir, now = () => Date.now(), fs = fsDefault, path = pathDefault } = {}) {
  if (!userDataDir) throw new TypeError("userDataDir is required");
  const file = path.join(userDataDir, "margyn_ai.db");
  const bak = `${file}.bak`;
  const dir = path.join(userDataDir, "ai-backups");
  let lastBak = 0;

  const read = (f) => {
    try {
      const stat = fs.lstatSync(f);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_BYTES) return null;
      const b = fs.readFileSync(f);
      return validHeader(b) ? b : null;
    } catch { return null; }
  };

  return {
    file,
    /** @returns {{bytes: Buffer|null, recovered: "none"|"backup"|"fresh", quarantined?: string}} */
    load() {
      const exists = fs.existsSync(file);
      const main = read(file);
      if (main) return { bytes: main, recovered: "none" };
      const b = read(bak);
      let quarantined;
      if (exists) {
        quarantined = `${file}.corrupt-${now()}`;
        try { fs.renameSync(file, quarantined); } catch { quarantined = undefined; }
      }
      if (b) return { bytes: b, recovered: "backup", quarantined };
      return { bytes: null, recovered: exists ? "fresh" : "none", quarantined };
    },
    save(bytes) {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
      if (!validHeader(buf)) throw new Error("Refusing to save: not a SQLite database.");
      if (buf.length > MAX_BYTES) throw new Error("AI database is too large.");
      const t = now();
      const current = read(file);
      if (current && t - lastBak > BAK_EVERY_MS) {
        try { atomicWrite(bak, current, fs, path); lastBak = t; }
        catch { /* keep the existing main DB; a backup failure must not block a normal save */ }
      }
      // Atomic replacement preserves the previous database if Windows/AV
      // temporarily locks the destination; never truncate the live DB as a fallback.
      atomicWrite(file, buf, fs, path);
      return buf.length;
    },
    /** timestamped copy in <userData>/ai-backups (newest 5 kept) */
    backupNow() {
      if (!fs.existsSync(file)) throw new Error("There is no AI database yet.");
      fs.mkdirSync(dir, { recursive: true });
      const name = `margyn_ai-${new Date(now()).toISOString().replace(/[:.]/g, "-")}.db`;
      fs.copyFileSync(file, path.join(dir, name));
      const all = fs.readdirSync(dir).filter((f) => /^margyn_ai-.*\.db$/.test(f)).sort();
      for (const old of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) { try { fs.unlinkSync(path.join(dir, old)); } catch {} }
      return path.join(dir, name);
    },
    info() {
      let size = 0, mtime = null;
      try { const s = fs.lstatSync(file); if (s.isFile() && !s.isSymbolicLink()) { size = s.size; mtime = s.mtimeMs; } } catch {}
      let backups = [];
      try { backups = fs.readdirSync(dir).filter((f) => /^margyn_ai-.*\.db$/.test(f)).sort().reverse(); } catch {}
      return { path: file, size, mtime, hasBackup: fs.existsSync(bak), backups };
    },
    /**
     * Remove legacy plaintext secrets from historical AI DB snapshots after
     * a successful migration. Every backup is refreshed from the sanitised
     * current database so non-secret user data is retained.
     */
    scrubBackups() {
      const current = read(file);
      if (!current) throw new Error("Cannot scrub AI database backups without a valid current database.");
      let updated = 0;
      const replaceWithCurrent = (target) => {
        const tmp = `${target}.scrub-${process.pid}`;
        try {
          fs.writeFileSync(tmp, current, { mode: 0o600 });
          try { fs.renameSync(tmp, target); }
          catch {
            fs.writeFileSync(target, current, { mode: 0o600 });
            try { fs.unlinkSync(tmp); } catch {}
          }
          updated += 1;
        } catch (error) {
          try { fs.unlinkSync(tmp); } catch {}
          throw error;
        }
      };
      if (fs.existsSync(bak)) replaceWithCurrent(bak);
      // Also scrub quarantined/carry-over files and interrupted write temps in
      // userData. They can otherwise retain pre-migration plaintext DB bytes.
      try {
        const relatedFiles = fs.readdirSync(path.dirname(file)).filter((name) =>
          /^margyn_ai\.db\.(?:corrupt-\d+|tmp-\d+|scrub-\d+)$/.test(name),
        );
        for (const name of relatedFiles) replaceWithCurrent(path.join(path.dirname(file), name));
      } catch (error) {
        if (!error || error.code !== "ENOENT") throw error;
      }
      try {
        for (const name of fs.readdirSync(dir)) {
          if (/^margyn_ai-.*\.db$/.test(name)) replaceWithCurrent(path.join(dir, name));
        }
      } catch (error) {
        if (!error || error.code !== "ENOENT") throw error;
      }
      return { updated };
    },
    /** latest timestamped backup bytes (for "restore"), then rolling .bak fallback */
    latestBackup() {
      try {
        const all = fs.readdirSync(dir).filter((f) => /^margyn_ai-.*\.db$/.test(f)).sort();
        for (let i = all.length - 1; i >= 0; i--) { const b = read(path.join(dir, all[i])); if (b) return { name: all[i], bytes: b }; }
      } catch {}
      const rolling = read(bak);
      return rolling ? { name: path.basename(bak), bytes: rolling } : null;
    },
    /** Preserve a logically corrupt SQLite file before the renderer replaces it with a recovered snapshot. */
    quarantine() {
      if (!fs.existsSync(file)) return null;
      const target = `${file}.corrupt-${now()}`;
      fs.renameSync(file, target);
      return target;
    },
    remove() {
      const related = fs.existsSync(userDataDir)
        ? fs.readdirSync(userDataDir).filter((name) => /^margyn_ai\.db(?:\.bak)?\.(?:tmp|restore|corrupt|scrub)-[^/]+$/.test(name))
        : [];
      for (const f of [file, bak, ...related.map((name) => path.join(userDataDir, name))]) {
        try { fs.unlinkSync(f); } catch {}
      }
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    },
  };
}

module.exports = { createAiDbStore, validHeader };
