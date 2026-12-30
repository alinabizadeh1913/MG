/**
 * Reliable system-clipboard text reader for both Electron (dev + packaged .exe)
 * and browser fallbacks. Never returns an unresolved Promise or the literal
 * "[object Promise]" string that appears when a Promise is coerced with String().
 */

async function resolveToString(value: unknown, depth = 0): Promise<string> {
  if (value == null) return "";
  if (typeof value === "string") {
    if (value === "[object Promise]" || value === "[object Object]") {
      throw new Error(
        "Clipboard contained an invalid value. Copy the text again from the external AI, then retry.",
      );
    }
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  // Thenable / Promise — unwrap up to a few levels.
  if (depth < 4 && typeof value === "object" && typeof (value as { then?: unknown }).then === "function") {
    try {
      const resolved = await (value as Promise<unknown>);
      return resolveToString(resolved, depth + 1);
    } catch (err) {
      throw new Error(
        err instanceof Error ? err.message : "Could not resolve clipboard content.",
      );
    }
  }
  // Typed array / buffer-like
  if (typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) {
    return new TextDecoder("utf-8", { fatal: false }).decode(value);
  }
  if (typeof Uint8Array !== "undefined" && value instanceof Uint8Array) {
    return new TextDecoder("utf-8", { fatal: false }).decode(value);
  }
  throw new Error(
    "Clipboard content is not plain text. Copy the external AI response as text and try again.",
  );
}

function unwrapEnvelope(envelope: unknown): unknown {
  if (envelope == null) return "";
  if (typeof envelope !== "object") return envelope;
  const e = envelope as Record<string, unknown>;
  if (e.ok === false) {
    const err = e.error as { message?: string } | undefined;
    throw new Error(err?.message || "Clipboard read failed.");
  }
  if ("data" in e) {
    const data = e.data;
    if (data && typeof data === "object" && "text" in (data as object)) {
      return (data as { text: unknown }).text;
    }
    return data;
  }
  if ("text" in e) return e.text;
  return envelope;
}

/**
 * Read plain text from the OS clipboard.
 * Prefers the Electron main-process bridge (works in dev and packaged builds
 * without the web Clipboard permission prompt). Falls back to navigator.clipboard.
 */
export async function readSystemClipboardText(): Promise<string> {
  const api =
    typeof window !== "undefined"
      ? (window as Window & { electronAPI?: { aiBridgeReadClipboard?: () => Promise<unknown> } }).electronAPI
      : undefined;

  if (api && typeof api.aiBridgeReadClipboard === "function") {
    try {
      const envelope = await api.aiBridgeReadClipboard();
      const raw = unwrapEnvelope(envelope);
      const text = await resolveToString(raw);
      if (text.trim()) return text;
      // Bridge reported empty — try web API as a second chance (dev browser shell).
    } catch (bridgeErr) {
      if (bridgeErr instanceof Error && /empty/i.test(bridgeErr.message)) {
        throw bridgeErr;
      }
      // Fall through to navigator when the bridge is unavailable or misbehaving.
    }
  }

  if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
    throw new Error(
      "Clipboard access is unavailable. Use the desktop app and allow clipboard access.",
    );
  }

  try {
    const webText = await navigator.clipboard.readText();
    return resolveToString(webText);
  } catch (err) {
    if (err instanceof Error && /permission|denied|secure/i.test(err.message)) {
      throw new Error(
        "Clipboard permission denied. In the desktop app this should not happen — restart MARGYN and try again.",
      );
    }
    throw err instanceof Error ? err : new Error("Could not read the clipboard.");
  }
}
