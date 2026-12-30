export interface ChatArtifact {
  id: string;
  name: string;
  mime: string;
  content: string;
  size: number;
}

const MAX_ARTIFACTS = 5;
const MAX_ARTIFACT_CHARS = 1_500_000;
const SAFE_NAME = /^[\p{L}\p{N}._ -]{1,100}$/u;
const EXT_MIME: Record<string, string> = {
  md: "text/markdown", txt: "text/plain", json: "application/json", csv: "text/csv",
  html: "text/html", htm: "text/html", xml: "application/xml", svg: "image/svg+xml",
  css: "text/css", js: "text/javascript", ts: "text/plain", tsx: "text/plain",
  jsx: "text/plain", py: "text/x-python", sql: "application/sql", yml: "text/yaml",
  yaml: "text/yaml", sh: "text/plain", ps1: "text/plain", diff: "text/x-diff", mermaid: "text/plain",
};

const safeName = (raw: string, index: number): string => {
  const leaf = String(raw || "").replace(/\\/g, "/").split("/").pop() || `artifact-${index + 1}.txt`;
  const clean = leaf.replace(/[^\p{L}\p{N}._ -]/gu, "_").replace(/^\.+/, "").slice(0, 100);
  return SAFE_NAME.test(clean) && /\.[a-z0-9]{1,8}$/i.test(clean) ? clean : `artifact-${index + 1}.txt`;
};

/**
 * Models can return plain-text files using a fenced block such as:
 * ```margyn-file:report.md
 * # Report ...
 * ```
 * The parser deliberately supports text/source formats only; binary assets
 * must be produced by a provider's native file/image tool in a later adapter.
 */
export function extractChatArtifacts(input: string): { text: string; artifacts: ChatArtifact[] } {
  const source = String(input || "");
  const artifacts: ChatArtifact[] = [];
  const pattern = /```margyn-file:([^\r\n`]{1,140})\r?\n([\s\S]*?)\r?\n```/g;
  let text = source.replace(pattern, (_full, rawName: string, body: string) => {
    if (artifacts.length >= MAX_ARTIFACTS) return _full;
    const content = String(body || "").replace(/^\n+|\n+$/g, "");
    if (!content || content.length > MAX_ARTIFACT_CHARS) return _full;
    const name = safeName(rawName.trim(), artifacts.length);
    const ext = name.split(".").pop()?.toLowerCase() || "txt";
    const mime = EXT_MIME[ext] || "text/plain";
    artifacts.push({
      id: `artifact_${Date.now().toString(36)}_${artifacts.length}`,
      name,
      mime,
      content,
      size: new TextEncoder().encode(content).byteLength,
    });
    return "";
  });
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return { text, artifacts };
}

export function normaliseStoredArtifacts(value: unknown): ChatArtifact[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_ARTIFACTS).filter((x): x is ChatArtifact => {
    if (!x || typeof x !== "object") return false;
    const a = x as Partial<ChatArtifact>;
    return typeof a.name === "string" && typeof a.content === "string" &&
      a.content.length <= MAX_ARTIFACT_CHARS && typeof a.mime === "string";
  }).map((a, i) => ({
    id: typeof a.id === "string" ? a.id : `artifact_stored_${i}`,
    name: safeName(a.name || "file.txt", i),
    mime: a.mime || "text/plain",
    content: a.content || "",
    size: Number.isFinite(a.size) ? Number(a.size) : new TextEncoder().encode(a.content || "").byteLength,
  }));
}
