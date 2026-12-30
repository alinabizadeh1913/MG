/**
 * Semantic chat-title metadata travels in the first assistant completion itself.
 * This avoids a second provider request (and its extra quota/token cost).
 */
export const CHAT_TITLE_TRAILER_MARKER = "\n[[MARGYN_TITLE:";
const CHAT_TITLE_TRAILER_OPEN = "[[MARGYN_TITLE:";
export const CHAT_TITLE_SYSTEM_INSTRUCTION = [
  "",
  "### PRIVATE CONVERSATION TITLE METADATA (MARGYN — NOT USER-FACING)",
  "After completing your answer, infer the central topic or task from the user's request and your answer, then append exactly one final metadata line in this format:",
  "[[MARGYN_TITLE: concise title]]",
  "Title rules: use the same language as the user's message; summarize the actual intent rather than copying the opening words; use 3–6 meaningful words where the language allows; keep it under 52 characters; use natural title casing for that language; no quotation marks, emoji, trailing punctuation, or generic labels such as 'New Conversation' or 'Chat'.",
  "This metadata line is internal application metadata. Do not explain it, refer to it, or include it anywhere except as the final line. It will be removed before the answer is shown or saved.",
].join("\n");

export function normaliseChatTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let title = value
    .replace(/[\r\n]+/g, " ")
    .replace(/\[\[MARGYN_TITLE:/gi, "")
    .replace(/\]\]/g, "")
    .replace(/^[\s\"'“”‘’`*_#:-]+|[\s\"'“”‘’`*_#.!?؟،؛:–—-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!title || /^(new conversation|new chat|chat|conversation|گفتگوی جدید|گفت‌وگوی جدید|چت جدید)$/i.test(title)) return null;
  if (title.length > 52) {
    const shortened = title.slice(0, 52);
    const boundary = shortened.lastIndexOf(" ");
    title = (boundary >= 24 ? shortened.slice(0, boundary) : shortened).trim();
  }
  return title.length >= 2 ? title : null;
}

/** Remove the final private title trailer from a model completion. */
export function extractChatTitleTrailer(input: string): { text: string; title: string | null } {
  const text = String(input || "");
  const match = text.match(/(?:^|\r?\n)\[\[MARGYN_TITLE:\s*([^\]\r\n]{1,100})\s*\]\]\s*$/i);
  if (!match || match.index === undefined) return { text, title: null };
  const title = normaliseChatTitle(match[1]);
  const cleanText = text.slice(0, match.index).replace(/[ \t]+$/g, "").trimEnd();
  return { text: cleanText, title };
}

/**
 * Streaming filter holds only a possible trailer prefix so private metadata
 * never flashes into the chat transcript while tokens arrive in small chunks.
 */
export function createChatTitleStreamFilter(onVisible: (delta: string) => void) {
  let buffer = "";
  let emitted = 0;
  let trailerSeen = false;

  const emitTo = (end: number) => {
    const safeEnd = Math.max(emitted, Math.min(end, buffer.length));
    if (safeEnd > emitted) onVisible(buffer.slice(emitted, safeEnd));
    emitted = safeEnd;
  };

  const findTrailerStart = () => {
    const openAt = buffer.lastIndexOf(CHAT_TITLE_TRAILER_OPEN);
    if (openAt < 0) return -1;
    if (openAt === 0) return 0;
    if (buffer[openAt - 1] === "\n") return openAt - 1;
    if (buffer[openAt - 1] === "\r") return openAt - 1;
    return -1;
  };

  const possibleTrailerPrefixLength = () => {
    const markers = [CHAT_TITLE_TRAILER_MARKER, CHAT_TITLE_TRAILER_OPEN];
    let longest = 0;
    for (const marker of markers) {
      const max = Math.min(buffer.length, marker.length);
      for (let length = max; length > longest; length--) {
        if (marker.startsWith(buffer.slice(-length))) { longest = length; break; }
      }
    }
    return longest;
  };

  return {
    push(delta: string) {
      if (!delta || trailerSeen) return;
      buffer += delta;
      const markerAt = findTrailerStart();
      if (markerAt >= 0) {
        trailerSeen = true;
        emitTo(markerAt);
        return;
      }
      emitTo(buffer.length - possibleTrailerPrefixLength());
    },
    finish(finalText: string) {
      const extracted = extractChatTitleTrailer(finalText);
      // Reconcile against the authoritative full response from the provider.
      // The streaming path may have withheld the marker's leading newline.
      const safeText = extracted.text;
      const remainder = safeText.slice(emitted);
      if (remainder) onVisible(remainder);
      buffer = safeText;
      emitted = safeText.length;
      trailerSeen = !!extractChatTitleTrailer(finalText).title;
      return extracted;
    },
    flushPartial() {
      if (trailerSeen) return;
      const markerAt = findTrailerStart();
      if (markerAt >= 0) {
        trailerSeen = true;
        emitTo(markerAt);
        return;
      }
      // On cancellation/error, don't leak a partial metadata marker.
      emitTo(buffer.length - possibleTrailerPrefixLength());
    },
  };
}

/** Offline fallback used only when a model doesn't emit valid title metadata. */
export function fallbackChatTitle(userText: string): string {
  let title = String(userText || "")
    .replace(/\[[^\]]*(?:attached file|pdf reference)[^\]]*\]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  title = title
    .replace(/^(?:hi|hello|hey|please|could you|can you|would you|help me|i want you to|i need you to)\s+/i, "")
    .replace(/^(?:سلام|درود|لطفاً|لطفا|میشه|می‌شه|میخوام|می‌خوام|می‌تونی|میتونی)\s+/u, "")
    .replace(/^[\s،,:;.!?؟-]+|[\s،,:;.!?؟-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!title) return "New conversation";
  return normaliseChatTitle(title) || title.slice(0, 52).trim();
}
