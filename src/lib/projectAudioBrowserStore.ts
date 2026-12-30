const DB_NAME = "margyn-dev-project-audio";
const DB_VERSION = 1;
const STORE_NAME = "page-audio";
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
  webm: "audio/webm",
};

export type BrowserProjectAudioInfo = {
  exists: true;
  projectId: string;
  page: number;
  fileName: string;
  extension: string;
  mime: string;
  bytes: number;
  modifiedAt: number;
  url?: string;
};

type StoredTrack = BrowserProjectAudioInfo & { id: string; blob: Blob };

function assertProjectAndPage(projectPath: string, page: number) {
  if (typeof projectPath !== "string" || !projectPath.trim() || projectPath.length > 4096) {
    throw new Error("Open a PDF/project before importing page audio.");
  }
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) {
    throw new Error("The current PDF page number is invalid.");
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("Browser audio storage is unavailable in this browser context."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open browser audio storage."));
    request.onblocked = () => reject(new Error("Browser audio storage is busy. Close other MARGYN tabs and retry."));
  });
}

async function projectKey(projectPath: string, page: number): Promise<{ id: string; projectId: string }> {
  assertProjectAndPage(projectPath, page);
  const normalized = projectPath.trim().replace(/\\/g, "/").toLowerCase();
  const bytes = new TextEncoder().encode(normalized);
  let digest: Uint8Array;
  if (globalThis.crypto?.subtle) {
    digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  } else {
    // Stable non-cryptographic fallback for older development browsers.
    let hash = 2166136261;
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
    digest = new Uint8Array(4);
    new DataView(digest.buffer).setUint32(0, hash, false);
  }
  const projectId = Array.from(digest, (part) => part.toString(16).padStart(2, "0")).join("");
  return { projectId, id: `${projectId}:page-${String(page).padStart(4, "0")}` };
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Browser audio storage operation failed."));
    transaction.onabort = () => reject(transaction.error || new Error("Browser audio storage operation was cancelled."));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Browser audio storage request failed."));
  });
}

function getExtension(fileName: string): string {
  return fileName.split(".").pop()?.toLowerCase() || "";
}

async function validateAudioFile(file: File): Promise<{ extension: string; mime: string }> {
  const extension = getExtension(file.name);
  const mime = MIME_BY_EXT[extension];
  if (!mime) throw new Error("Unsupported audio format. Supported formats: MP3, M4A, MP4, AAC, WAV, OGG, OPUS, FLAC and WEBM.");
  if (file.size <= 0 || file.size > MAX_AUDIO_BYTES) throw new Error("The audio file is empty or exceeds the 100 MB size limit.");

  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const ascii = (start: number, end: number) => String.fromCharCode(...header.slice(start, end));
  let valid = false;
  if (extension === "mp3") valid = ascii(0, 3) === "ID3" || (header[0] === 0xff && (header[1] & 0xe0) === 0xe0);
  else if (extension === "wav") valid = ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE";
  else if (extension === "flac") valid = ascii(0, 4) === "fLaC";
  else if (extension === "ogg" || extension === "opus") valid = ascii(0, 4) === "OggS";
  else if (extension === "m4a" || extension === "mp4") valid = header.length >= 12 && ascii(4, 8) === "ftyp";
  else if (extension === "aac") valid = header[0] === 0xff && (header[1] & 0xf6) === 0xf0;
  else if (extension === "webm") valid = header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
  if (!valid) throw new Error("The selected file does not look like a valid audio file for its extension.");
  return { extension, mime };
}

export async function getBrowserProjectAudioInfo(projectPath: string, page: number): Promise<BrowserProjectAudioInfo | null> {
  const key = await projectKey(projectPath, page);
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const done = transactionDone(tx);
    const record = await requestResult(tx.objectStore(STORE_NAME).get(key.id)) as StoredTrack | undefined;
    await done;
    if (!record) return null;
    const { blob: _blob, id: _id, ...info } = record;
    return info;
  } finally { db.close(); }
}

export async function loadBrowserProjectAudio(projectPath: string, page: number): Promise<BrowserProjectAudioInfo | null> {
  const key = await projectKey(projectPath, page);
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const done = transactionDone(tx);
    const record = await requestResult(tx.objectStore(STORE_NAME).get(key.id)) as StoredTrack | undefined;
    await done;
    if (!record) return null;
    // Do not leak the full Blob into React state. The object URL keeps the
    // browser's media pipeline connected to IndexedDB-backed bytes without
    // retaining a second JS reference to a potentially large audio file.
    const { blob, id: _id, ...info } = record;
    return { ...info, url: URL.createObjectURL(blob) };
  } finally { db.close(); }
}

async function writeBrowserProjectAudio(
  projectPath: string,
  page: number,
  file: File,
  mode: "add" | "replace",
): Promise<BrowserProjectAudioInfo> {
  const key = await projectKey(projectPath, page);
  const { extension, mime } = await validateAudioFile(file);
  const db = await openDatabase();
  const modifiedAt = Date.now();
  const record: StoredTrack = {
    id: key.id,
    exists: true,
    projectId: key.projectId,
    page,
    fileName: file.name,
    extension,
    mime: file.type && file.type.startsWith("audio/") ? file.type : mime,
    bytes: file.size,
    modifiedAt,
    blob: file.slice(0, file.size, mime),
  };
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const done = new Promise<void>((resolve, reject) => {
      let operationError: Error | null = null;
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(operationError || tx.error || new Error("Browser audio storage operation failed."));
      tx.onabort = () => reject(operationError || tx.error || new Error("Browser audio storage operation was cancelled."));
      const current = store.get(key.id);
      current.onsuccess = () => {
        const exists = !!current.result;
        if (mode === "add" && exists) {
          operationError = new Error(`Page ${page} already has an imported audio file. Only one voice track is allowed per page.`);
          try { tx.abort(); } catch { /* transaction may already have completed */ }
          return;
        }
        if (mode === "replace" && !exists) {
          operationError = new Error(`Page ${page} does not have an audio file to replace.`);
          try { tx.abort(); } catch { /* transaction may already have completed */ }
          return;
        }
        store.put(record);
      };
      current.onerror = () => { operationError = current.error || new Error("Could not check the existing page audio."); try { tx.abort(); } catch {} };
    });
    await done;
    const { blob: _blob, id: _id, ...info } = record;
    return info;
  } finally { db.close(); }
}

/** Insert-only write: keeps the one-track-per-page rule. */
export async function saveBrowserProjectAudio(projectPath: string, page: number, file: File): Promise<BrowserProjectAudioInfo> {
  return writeBrowserProjectAudio(projectPath, page, file, "add");
}

/** Explicit replacement, called only after the user confirms in the UI. */
export async function replaceBrowserProjectAudio(projectPath: string, page: number, file: File): Promise<BrowserProjectAudioInfo> {
  return writeBrowserProjectAudio(projectPath, page, file, "replace");
}

/** Delete one saved track without touching any other project/page. */
export async function deleteBrowserProjectAudio(projectPath: string, page: number): Promise<{ deleted: boolean; projectId: string; page: number; fileName?: string; bytes?: number }> {
  const key = await projectKey(projectPath, page);
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    let deleted: { deleted: boolean; projectId: string; page: number; fileName?: string; bytes?: number } = { deleted: false, projectId: key.projectId, page };
    await new Promise<void>((resolve, reject) => {
      let operationError: Error | null = null;
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(operationError || tx.error || new Error("Browser audio deletion failed."));
      tx.onabort = () => reject(operationError || tx.error || new Error("Browser audio deletion was cancelled."));
      const current = store.get(key.id);
      current.onsuccess = () => {
        const record = current.result as StoredTrack | undefined;
        if (!record) return;
        deleted = { deleted: true, projectId: key.projectId, page, fileName: record.fileName, bytes: record.bytes };
        store.delete(key.id);
      };
      current.onerror = () => { operationError = current.error || new Error("Could not read the page audio record."); try { tx.abort(); } catch {} };
    });
    return deleted;
  } finally { db.close(); }
}

