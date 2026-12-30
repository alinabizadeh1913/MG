/**
 * Durable IndexedDB adapter for browser-only development sessions.
 * Electron builds continue to use their separate, atomic on-disk stores.
 * The browser adapter stores independent SQLite snapshots for the Core and
 * AI databases and keeps one previous snapshot for recovery.
 */
const DB_NAME = "margyn-dev-database-storage";
const DB_VERSION = 1;
const STORE_NAME = "sqlite-snapshots";

type Snapshot = { key: string; bytes: ArrayBuffer; updatedAt: number };

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Persistent browser database storage is unavailable in this browser context."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open MARGYN browser database storage."));
    request.onblocked = () => reject(new Error("MARGYN browser database storage is busy. Close other MARGYN tabs and retry."));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("MARGYN browser database storage request failed."));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("MARGYN browser database transaction failed."));
    transaction.onabort = () => reject(transaction.error || new Error("MARGYN browser database transaction was cancelled."));
  });
}

function keys(name: string) {
  if (name !== "core" && name !== "ai") throw new Error("Unknown MARGYN database store.");
  return { primary: `${name}:primary`, backup: `${name}:backup` };
}

export async function loadBrowserSqlite(name: "core" | "ai"): Promise<Uint8Array | null> {
  const { primary } = keys(name);
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const done = transactionDone(tx);
    const row = await requestResult(tx.objectStore(STORE_NAME).get(primary)) as Snapshot | undefined;
    await done;
    return row?.bytes ? new Uint8Array(row.bytes) : null;
  } finally { db.close(); }
}

export async function loadBrowserSqliteBackup(name: "core" | "ai"): Promise<Uint8Array | null> {
  const { backup } = keys(name);
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const done = transactionDone(tx);
    const row = await requestResult(tx.objectStore(STORE_NAME).get(backup)) as Snapshot | undefined;
    await done;
    return row?.bytes ? new Uint8Array(row.bytes) : null;
  } finally { db.close(); }
}

/**
 * Atomically rotate the previous primary snapshot to backup and install the
 * new snapshot in one IndexedDB transaction. A quota/write failure preserves
 * the prior database instead of reporting a false successful save.
 */
export async function saveBrowserSqlite(name: "core" | "ai", bytes: Uint8Array): Promise<void> {
  const { primary, backup } = keys(name);
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 100) {
    throw new Error("Refusing to persist an invalid SQLite database snapshot.");
  }
  const copy = bytes.slice().buffer;
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const done = transactionDone(tx);
    const currentRequest = store.get(primary);
    currentRequest.onsuccess = () => {
      const current = currentRequest.result as Snapshot | undefined;
      if (current?.bytes) store.put({ key: backup, bytes: current.bytes, updatedAt: current.updatedAt } satisfies Snapshot);
      store.put({ key: primary, bytes: copy, updatedAt: Date.now() } satisfies Snapshot);
    };
    currentRequest.onerror = () => { try { tx.abort(); } catch { /* transaction already inactive */ } };
    await done;
  } finally { db.close(); }
}

/** Preserve the current snapshot before a schema migration. */
export async function backupBrowserSqlite(name: "core" | "ai"): Promise<string | null> {
  const { primary, backup } = keys(name);
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const done = transactionDone(tx);
    const currentRequest = store.get(primary);
    currentRequest.onsuccess = () => {
      const current = currentRequest.result as Snapshot | undefined;
      if (current?.bytes) store.put({ key: backup, bytes: current.bytes, updatedAt: current.updatedAt } satisfies Snapshot);
    };
    await done;
    return `${DB_NAME}/${backup}`;
  } finally { db.close(); }
}

/** Keep a corrupt snapshot for diagnosis before recovering from its backup. */
export async function quarantineBrowserSqlite(name: "core" | "ai"): Promise<string | null> {
  const { primary } = keys(name);
  const db = await openDatabase();
  const quarantineKey = `${name}:quarantine:${Date.now()}`;
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const done = transactionDone(tx);
    const currentRequest = store.get(primary);
    currentRequest.onsuccess = () => {
      const current = currentRequest.result as Snapshot | undefined;
      if (current?.bytes) store.put({ key: quarantineKey, bytes: current.bytes, updatedAt: current.updatedAt } satisfies Snapshot);
      store.delete(primary);
    };
    await done;
    return `${DB_NAME}/${quarantineKey}`;
  } finally { db.close(); }
}
