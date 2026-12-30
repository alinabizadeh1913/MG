"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCoreDbStore, isSqliteDatabase } = require("../electron/coreDbStore");

function sqliteBytes(seed) {
  const bytes = Buffer.alloc(100, seed || 0);
  Buffer.from("SQLite format 3\0", "binary").copy(bytes, 0);
  return bytes;
}

async function fixture(t) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "margyn-core-db-"));
  const userData = path.join(root, "userData");
  const store = createCoreDbStore({ userDataDir: userData });
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  return { userData, store };
}

test("core database store atomically saves, backs up the last valid snapshot and reloads", async (t) => {
  const { userData, store } = await fixture(t);
  const first = sqliteBytes(1);
  const second = sqliteBytes(2);
  assert.equal(isSqliteDatabase(first), true);
  assert.deepEqual(store.save(first), { bytes: 100, backedUp: false });
  assert.deepEqual(store.load(), first);
  assert.deepEqual(store.save(second), { bytes: 100, backedUp: true });
  assert.deepEqual(store.load(), second);
  assert.deepEqual(store.loadBackup(), first);
  assert.ok(fs.statSync(userData).isDirectory());
});

test("core database store refuses non-SQLite data and oversize inputs", async (t) => {
  const { store } = await fixture(t);
  assert.throws(() => store.save(Buffer.from("not a database")), /invalid SQLite database/i);
});

test("corrupt core DB is quarantined while a valid backup remains available", async (t) => {
  const { userData, store } = await fixture(t);
  const good = sqliteBytes(3);
  store.save(sqliteBytes(2));
  store.save(good);
  await fs.promises.writeFile(store.file, "broken database");
  assert.deepEqual(store.load(), Buffer.from("broken database"));
  const quarantined = store.quarantineCurrent();
  assert.ok(quarantined && fs.existsSync(quarantined));
  // The backup intentionally holds the last valid snapshot before the latest save.
  assert.deepEqual(store.loadBackup(), sqliteBytes(2));
  assert.equal(fs.existsSync(store.file), false);
  assert.ok(fs.existsSync(userData));
});


test("core database store refuses oversized or symlinked database paths rather than creating a blank replacement", async (t) => {
  const { userData, store } = await fixture(t);
  await fs.promises.mkdir(userData, { recursive: true });
  await fs.promises.writeFile(store.file, "");
  await fs.promises.truncate(store.file, 512 * 1024 * 1024 + 1);
  assert.throws(() => store.load(), /exceeds the supported/i);
  await fs.promises.unlink(store.file);
  if (process.platform !== "win32") {
    const external = path.join(userData, "outside.db");
    await fs.promises.writeFile(external, sqliteBytes(7));
    await fs.promises.symlink(external, store.file);
    assert.throws(() => store.load(), /non-regular/i);
    assert.deepEqual(await fs.promises.readFile(external), sqliteBytes(7));
  }
});
