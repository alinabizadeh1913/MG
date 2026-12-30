"use strict";

const fs = require("node:fs");
const { Readable } = require("node:stream");

function parseByteRange(value, size) {
  if (!value) return null;
  if (!Number.isSafeInteger(size) || size <= 0) return { invalid: true };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(String(value).trim());
  if (!match || (!match[1] && !match[2])) return { invalid: true };

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { invalid: true };
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) {
      return { invalid: true };
    }
    end = Math.min(end, size - 1);
  }
  return { start, end, length: end - start + 1 };
}

function createProjectAudioProtocolHandler(options = {}) {
  const store = options.store;
  const resolveToken = options.resolveToken;
  const createReadStream = options.createReadStream || fs.createReadStream;
  const toWebStream = options.toWebStream || ((stream) => Readable.toWeb(stream));
  if (!store || typeof store.getPlaybackFile !== "function" || typeof resolveToken !== "function") {
    throw new Error("Project audio protocol requires a managed audio store and token resolver.");
  }

  return async function handleProjectAudioRequest(request) {
    try {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
      }
      const url = new URL(request.url);
      if (url.protocol !== "margyn-audio:" || url.hostname !== "play") {
        return new Response("Not found", { status: 404 });
      }
      const token = url.pathname.replace(/^\//, "");
      if (!/^[a-f0-9]{64}$/.test(token) || url.pathname !== `/${token}`) {
        return new Response("Not found", { status: 404 });
      }
      const target = resolveToken(token);
      if (!target || typeof target.projectPath !== "string" || !Number.isSafeInteger(target.page)) {
        return new Response("Not found", { status: 404 });
      }
      const audio = await store.getPlaybackFile(target.projectPath, target.page);
      if (!audio || !Number.isSafeInteger(audio.bytes) || audio.bytes <= 0) {
        return new Response("Not found", { status: 404 });
      }

      const headers = new Headers({
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "Content-Type": audio.mime || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
      });
      const rangeHeader = request.headers?.get?.("range") || "";
      const range = parseByteRange(rangeHeader, audio.bytes);
      if (range?.invalid) {
        headers.set("Content-Range", `bytes */${audio.bytes}`);
        return new Response(null, { status: 416, headers });
      }

      let status = 200;
      let start = 0;
      let end = audio.bytes - 1;
      if (range) {
        status = 206;
        start = range.start;
        end = range.end;
        headers.set("Content-Range", `bytes ${start}-${end}/${audio.bytes}`);
      }
      headers.set("Content-Length", String(end - start + 1));
      if (request.method === "HEAD") return new Response(null, { status, headers });

      const stream = createReadStream(audio.filePath, { start, end });
      return new Response(toWebStream(stream), { status, headers });
    } catch (error) {
      // Do not leak local file paths or OS details through the custom protocol.
      return new Response("Audio stream unavailable", { status: 500, headers: { "Cache-Control": "no-store" } });
    }
  };
}

module.exports = { createProjectAudioProtocolHandler, parseByteRange };
