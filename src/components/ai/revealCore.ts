/** Presentation only: the response text itself is never altered. */
export function nextLength(text: string, len: number, frames = 1): number {
  const left = text.length - len;
  if (left <= 0) return text.length;
  let n = len + Math.max(3, Math.ceil(left / 24)) * frames;
  if (n >= text.length) return text.length;
  const space = text.slice(n, n + 16).search(/\s/);
  if (space >= 0) n += space + 1;
  return Math.min(n, text.length);
}
/** Partial Markdown for display: hold back a half table row, close an open code fence. */
export function visibleMarkdown(text: string, len: number): string {
  if (len >= text.length) return text;
  let part = text.slice(0, len);
  const fences = part.match(/^\s*```/gm)?.length ?? 0;
  if (fences % 2) return part + "\n```";
  const start = part.lastIndexOf("\n") + 1;
  if (part.slice(start).trimStart().startsWith("|")) part = part.slice(0, start);
  return part;
}
