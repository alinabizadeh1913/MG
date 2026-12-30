"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const AUDIO_EXTENSIONS = Object.freeze(["mp3", "m4a", "mp4", "aac", "wav", "ogg", "opus", "flac", "webm"]);
const MIME_BY_EXT = Object.freeze({
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
  webm: "audio/webm",
});

function assertProjectAndPage(projectPath, page) {
  if (typeof projectPath !== "string" || !projectPath.trim() || projectPath.length > 4096) {
    throw new Error("Open a PDF/project before importing page audio.");
  }
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) {
    throw new Error("The current PDF page number is invalid.");
  }
}

function getAudioExtension(filePath) {
  const ext = path.extname(String(filePath || "")).slice(1).toLowerCase();
  return AUDIO_EXTENSIONS.includes(ext) ? ext : "";
}

function hasAudioSignature(bytes, ext) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4) return false;
  if (ext === "mp3") {
    return bytes.subarray(0, 3).toString("ascii") === "ID3" ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  }
  if (ext === "wav") return bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WAVE";
  if (ext === "flac") return bytes.subarray(0, 4).toString("ascii") === "fLaC";
  if (ext === "ogg" || ext === "opus") return bytes.subarray(0, 4).toString("ascii") === "OggS";
  if (ext === "m4a" || ext === "mp4") return bytes.length >= 12 && bytes.subarray(4, 8).toString("ascii") === "ftyp";
  if (ext === "aac") return bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0;
  if (ext === "webm") return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return false;
}

async function validateAudioSource(sourcePath) {
  if (typeof sourcePath !== "string" || !sourcePath.trim() || sourcePath.length > 8192) throw new Error("Select one audio file to import.");
  const source = path.resolve(sourcePath);
  const ext = getAudioExtension(source);
  if (!ext) throw new Error(`Unsupported audio format. Supported formats: ${AUDIO_EXTENSIONS.map((item) => `.${item}`).join(", ")}.`);
  const sourceStat = await fs.lstat(source);
  if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) throw new Error("The selected audio source must be a regular file.");
  if (sourceStat.size <= 0 || sourceStat.size > MAX_AUDIO_BYTES) throw new Error("The audio file is empty or exceeds the 100 MB size limit.");
  const sample = await fs.open(source, "r");
  let header;
  try {
    const length = Math.min(32, sourceStat.size);
    header = Buffer.alloc(length);
    await sample.read(header, 0, length, 0);
  } finally { await sample.close(); }
  if (!hasAudioSignature(header, ext)) throw new Error("The selected file does not look like a valid audio file for its extension.");
  return { source, ext, sourceStat };
}

function createProjectAudioStore(options = {}) {
  const userDataDir = options.userDataDir;
  if (typeof userDataDir !== "string" || !userDataDir.trim()) throw new Error("A user-data directory is required for project audio storage.");
  const rootDir = path.join(userDataDir, "project-audio");

  function projectDirectory(projectPath) {
    if (typeof projectPath !== "string" || !projectPath.trim() || projectPath.length > 4096) {
      throw new Error("Open a PDF/project before importing page audio.");
    }
    const identity = path.resolve(projectPath.trim());
    const stableIdentity = process.platform === "win32" ? identity.toLowerCase() : identity;
    const projectId = crypto.createHash("sha256").update(stableIdentity, "utf8").digest("hex");
    return { dir: path.join(rootDir, projectId), projectId };
  }

  function pageBase(page) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) throw new Error("The current PDF page number is invalid.");
    return `page-${String(page).padStart(4, "0")}`;
  }

  async function assertManagedDirectory(dir, create = false) {
    if (create) await fs.mkdir(dir, { recursive: true });
    try {
      const stat = await fs.lstat(dir);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error("The project audio storage path is not a regular directory.");
      }
      return true;
    } catch (error) {
      if (error && error.code === "ENOENT") return false;
      throw error;
    }
  }

  async function findPageAudio(dir, base) {
    const found = [];
    for (const ext of AUDIO_EXTENSIONS) {
      const filePath = path.join(dir, `${base}.${ext}`);
      try {
        const stat = await fs.lstat(filePath);
        if (stat.isSymbolicLink() || !stat.isFile()) {
          throw new Error("A page audio entry is not a regular file. Remove the invalid entry and retry.");
        }
        found.push({ filePath, ext, size: stat.size, modifiedAt: stat.mtimeMs });
      } catch (error) {
        if (error && error.code !== "ENOENT") throw error;
      }
    }
    if (found.length > 1) throw new Error("This project page has conflicting audio files. Keep only one audio file for the page.");
    return found[0] || null;
  }

  async function info(projectPath, page) {
    assertProjectAndPage(projectPath, page);
    const { dir, projectId } = projectDirectory(projectPath);
    const exists = await assertManagedDirectory(rootDir) && await assertManagedDirectory(dir);
    const audio = exists ? await findPageAudio(dir, pageBase(page)) : null;
    if (!audio) return { exists: false, projectId, page };
    return {
      exists: true,
      projectId,
      page,
      fileName: path.basename(audio.filePath),
      extension: audio.ext,
      mime: MIME_BY_EXT[audio.ext] || "application/octet-stream",
      bytes: audio.size,
      modifiedAt: audio.modifiedAt,
    };
  }

  async function load(projectPath, page) {
    const metadata = await info(projectPath, page);
    if (!metadata.exists) return null;
    const { dir } = projectDirectory(projectPath);
    const audio = await findPageAudio(dir, pageBase(page));
    if (!audio) return null;
    const bytes = await fs.readFile(audio.filePath);
    return { ...metadata, data: new Uint8Array(bytes) };
  }

  // Resolve the managed file for the streaming protocol. The renderer never
  // receives a filesystem path or a full 100 MB Uint8Array over IPC.
  async function getPlaybackFile(projectPath, page) {
    assertProjectAndPage(projectPath, page);
    const { dir, projectId } = projectDirectory(projectPath);
    const rootExists = await assertManagedDirectory(rootDir);
    if (!rootExists || !(await assertManagedDirectory(dir))) return null;
    const audio = await findPageAudio(dir, pageBase(page));
    if (!audio) return null;
    return {
      projectId,
      page,
      filePath: audio.filePath,
      fileName: path.basename(audio.filePath),
      extension: audio.ext,
      mime: MIME_BY_EXT[audio.ext] || "application/octet-stream",
      bytes: audio.size,
      modifiedAt: audio.modifiedAt,
    };
  }

  async function saveFromFile(projectPath, page, sourcePath) {
    assertProjectAndPage(projectPath, page);
    const { source, ext, sourceStat } = await validateAudioSource(sourcePath);

    const { dir, projectId } = projectDirectory(projectPath);
    await assertManagedDirectory(rootDir, true);
    await assertManagedDirectory(dir, true);
    const base = pageBase(page);
    const lockPath = path.join(dir, `${base}.import.lock`);
    let lock;
    try {
      lock = await fs.open(lockPath, "wx", 0o600);
    } catch (error) {
      if (error && error.code === "EEXIST") throw new Error("An audio import is already in progress for this page.");
      throw error;
    }
    const targetPath = path.join(dir, `${base}.${ext}`);
    const tempPath = path.join(dir, `.${base}.${process.pid}-${crypto.randomBytes(6).toString("hex")}.tmp`);
    try {
      const existing = await findPageAudio(dir, base);
      if (existing) throw new Error(`Page ${page} already has an imported audio file. Only one voice track is allowed per page.`);
      await fs.copyFile(source, tempPath, require("node:fs").constants.COPYFILE_EXCL);
      const copiedStat = await fs.stat(tempPath);
      if (copiedStat.size !== sourceStat.size) throw new Error("The audio file changed while it was being imported. Please retry.");
      try {
        // A hard-link creation is atomic and fails rather than overwriting a
        // file that appeared after the initial one-audio-per-page check.
        await fs.link(tempPath, targetPath);
        await fs.unlink(tempPath);
      } catch (error) {
        if (error && error.code === "EEXIST") {
          const existingNow = await findPageAudio(dir, base);
          if (existingNow) throw new Error(`Page ${page} already has an imported audio file. Only one voice track is allowed per page.`);
          throw error;
        }
        // A few filesystems do not support hard links. COPYFILE_EXCL still
        // guarantees that the destination cannot silently replace a track.
        if (error && ["EPERM", "ENOTSUP", "EOPNOTSUPP"].includes(error.code)) {
          try {
            await fs.copyFile(tempPath, targetPath, require("node:fs").constants.COPYFILE_EXCL);
            await fs.unlink(tempPath);
          } catch (copyError) {
            if (copyError && copyError.code === "EEXIST") {
              const existingNow = await findPageAudio(dir, base);
              if (existingNow) throw new Error(`Page ${page} already has an imported audio file. Only one voice track is allowed per page.`);
            }
            throw copyError;
          }
        } else {
          throw error;
        }
      }
      const saved = await fs.stat(targetPath);
      return {
        exists: true,
        projectId,
        page,
        fileName: path.basename(targetPath),
        extension: ext,
        mime: MIME_BY_EXT[ext],
        bytes: saved.size,
        modifiedAt: saved.mtimeMs,
      };
    } finally {
      try { await fs.unlink(tempPath); } catch {}
      try { await lock.close(); } catch {}
      try { await fs.unlink(lockPath); } catch {}
    }
  }


  /** Replace the page's one existing audio track without ever leaving a partial file. */
  async function replaceFromFile(projectPath, page, sourcePath) {
    assertProjectAndPage(projectPath, page);
    const { source, ext, sourceStat } = await validateAudioSource(sourcePath);
    const { dir, projectId } = projectDirectory(projectPath);
    if (!(await assertManagedDirectory(rootDir)) || !(await assertManagedDirectory(dir))) {
      throw new Error(`Page ${page} does not have an audio file to replace.`);
    }
    const base = pageBase(page);
    const lockPath = path.join(dir, `${base}.import.lock`);
    let lock;
    try { lock = await fs.open(lockPath, "wx", 0o600); }
    catch (error) {
      if (error && error.code === "EEXIST") throw new Error("An audio operation is already in progress for this page.");
      throw error;
    }
    const tempPath = path.join(dir, `.${base}.${process.pid}-${crypto.randomBytes(6).toString("hex")}.replace.tmp`);
    let oldAudioBackup = null;
    let previousPath = null;
    let installed = false;
    try {
      const existing = await findPageAudio(dir, base);
      if (!existing) throw new Error(`Page ${page} does not have an audio file to replace.`);
      previousPath = existing.filePath;
      await fs.copyFile(source, tempPath, require("node:fs").constants.COPYFILE_EXCL);
      const copiedStat = await fs.stat(tempPath);
      if (copiedStat.size !== sourceStat.size) throw new Error("The audio file changed while it was being imported. Please retry.");

      // Move the old track to a private rollback name first. The new track is
      // then renamed into place; on any failure the old audio is restored.
      oldAudioBackup = path.join(dir, `.${base}.${process.pid}-${crypto.randomBytes(6).toString("hex")}.previous.tmp`);
      await fs.rename(existing.filePath, oldAudioBackup);
      const targetPath = path.join(dir, `${base}.${ext}`);
      try {
        await fs.rename(tempPath, targetPath);
        installed = true;
      } catch (error) {
        try { await fs.rename(oldAudioBackup, existing.filePath); oldAudioBackup = null; } catch { /* leave recoverable previous file */ }
        throw error;
      }
      try { await fs.unlink(oldAudioBackup); oldAudioBackup = null; } catch { /* keep a recoverable hidden previous copy */ }
      const saved = await fs.stat(targetPath);
      return { exists: true, projectId, page, fileName: path.basename(targetPath), extension: ext, mime: MIME_BY_EXT[ext], bytes: saved.size, modifiedAt: saved.mtimeMs };
    } finally {
      try { await fs.unlink(tempPath); } catch {}
      if (!installed && oldAudioBackup && previousPath) {
        try {
          const original = await findPageAudio(dir, base);
          if (!original) await fs.rename(oldAudioBackup, previousPath);
        } catch { /* preserve the backup file if restoration is blocked */ }
      }
      try { await lock.close(); } catch {}
      try { await fs.unlink(lockPath); } catch {}
    }
  }

  /** Delete only this project's current page track; never touches another page/project. */
  async function deletePageAudio(projectPath, page) {
    assertProjectAndPage(projectPath, page);
    const { dir, projectId } = projectDirectory(projectPath);
    if (!(await assertManagedDirectory(rootDir)) || !(await assertManagedDirectory(dir))) {
      return { deleted: false, projectId, page };
    }
    const base = pageBase(page);
    const lockPath = path.join(dir, `${base}.import.lock`);
    let lock;
    try { lock = await fs.open(lockPath, "wx", 0o600); }
    catch (error) {
      if (error && error.code === "EEXIST") throw new Error("An audio operation is already in progress for this page.");
      throw error;
    }
    try {
      const existing = await findPageAudio(dir, base);
      if (!existing) return { deleted: false, projectId, page };
      await fs.unlink(existing.filePath);
      return { deleted: true, projectId, page, fileName: path.basename(existing.filePath), bytes: existing.size };
    } finally {
      try { await lock.close(); } catch {}
      try { await fs.unlink(lockPath); } catch {}
    }
  }


  async function moveProject(fromProjectPath, toProjectPath) {
    assertProjectAndPage(fromProjectPath, 1);
    assertProjectAndPage(toProjectPath, 1);
    const source = projectDirectory(fromProjectPath);
    const destination = projectDirectory(toProjectPath);
    if (source.projectId === destination.projectId) return { movedPages: 0, projectId: destination.projectId };
    if (!(await assertManagedDirectory(rootDir)) || !(await assertManagedDirectory(source.dir))) {
      return { movedPages: 0, projectId: destination.projectId };
    }

    const names = await fs.readdir(source.dir);
    const activeSourceImport = names.find((name) => /^page-\d{4,}\.import\.lock$/i.test(name));
    if (activeSourceImport) {
      const page = Number(activeSourceImport.match(/^page-(\d{4,})/i)?.[1]);
      throw new Error(`Page ${page || "audio"} is currently being imported. Save the project again after the import finishes.`);
    }
    const audioNames = names.filter((name) => /^page-\d{4,}\.(?:mp3|m4a|mp4|aac|wav|ogg|opus|flac|webm)$/i.test(name));
    const pages = [...new Set(audioNames.map((name) => Number(name.match(/^page-(\d{4,})/i)?.[1])).filter((page) => Number.isSafeInteger(page) && page > 0))].sort((a, b) => a - b);
    if (!pages.length) return { movedPages: 0, projectId: destination.projectId };

    await assertManagedDirectory(destination.dir, true);
    // Preflight every page before moving any file, so a collision or active
    // import never produces a partially migrated project.
    const moves = [];
    for (const page of pages) {
      const base = pageBase(page);
      const sourceLock = path.join(source.dir, `${base}.import.lock`);
      const destinationLock = path.join(destination.dir, `${base}.import.lock`);
      for (const lockPath of [sourceLock, destinationLock]) {
        try { await fs.lstat(lockPath); throw new Error(`Page ${page} audio is currently being imported. Save the project again after the import finishes.`); }
        catch (error) { if (!error || error.code !== "ENOENT") throw error; }
      }
      const sourceAudio = await findPageAudio(source.dir, base);
      if (!sourceAudio) continue;
      const destinationAudio = await findPageAudio(destination.dir, base);
      if (destinationAudio) throw new Error(`The destination project already has audio for page ${page}; no audio was moved.`);
      moves.push({ page, sourcePath: sourceAudio.filePath, destinationPath: path.join(destination.dir, `${base}.${sourceAudio.ext}`) });
    }

    let movedPages = 0;
    for (const item of moves) {
      try {
        await fs.link(item.sourcePath, item.destinationPath);
        await fs.unlink(item.sourcePath);
      } catch (error) {
        if (error && ["EPERM", "ENOTSUP", "EOPNOTSUPP"].includes(error.code)) {
          await fs.copyFile(item.sourcePath, item.destinationPath, require("node:fs").constants.COPYFILE_EXCL);
          await fs.unlink(item.sourcePath);
        } else {
          throw error;
        }
      }
      movedPages += 1;
    }
    try { await fs.rmdir(source.dir); } catch (error) { if (!error || !["ENOTEMPTY", "EEXIST"].includes(error.code)) throw error; }
    return { movedPages, projectId: destination.projectId };
  }

  return Object.freeze({ info, load, getPlaybackFile, saveFromFile, replaceFromFile, deletePageAudio, moveProject, rootDir });
}

module.exports = {
  createProjectAudioStore,
  AUDIO_EXTENSIONS,
  MIME_BY_EXT,
  MAX_AUDIO_BYTES,
  getAudioExtension,
  hasAudioSignature,
};
