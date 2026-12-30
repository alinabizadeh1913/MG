import type { NormMessage, SourcePage } from "./types";

/**
 * Cheap token estimate (no tokenizer dependency): ~4 chars/token for Latin text,
 * ~2 chars/token for Arabic-script / CJK / other non-ASCII. Estimates only; real
 * limits are enforced by the provider and "context_length" errors are handled.
 */
export function estimateTokens(text: string): number {
  let latin = 0, other = 0;
  for (let i = 0; i < text.length; i++) (text.charCodeAt(i) < 0x250 ? latin++ : other++);
  return Math.ceil(latin / 4 + other / 1.8);
}

export const messageTokens = (m: NormMessage) =>
  estimateTokens(m.text) + 6 + (m.images ? m.images.length * 900 : 0);

export interface ChatTurn { seq: number; role: "user" | "assistant"; content: string }

export interface ContextBudget {
  contextTokens: number;
  maxOutputTokens: number;
  /** safety factor so estimate error does not overflow the window */
  safety?: number;
}

export const usableTokens = (b: ContextBudget) =>
  Math.max(1000, Math.floor(b.contextTokens * (b.safety ?? 0.8)) - b.maxOutputTokens);

export interface ContextPlan {
  messages: NormMessage[];
  /** turns that did not fit and are not covered by the summary yet */
  toSummarize: ChatTurn[];
  needsCompaction: boolean;
  /** even the source + newest question do not fit */
  tooLarge: boolean;
  estimatedTokens: number;
  keptTurns: number;
}

/**
 * Build the provider request context for a follow-up. The logical conversation
 * lives in MARGYN's database; each provider request is rebuilt statelessly:
 *   [source+task] [summary of older turns] [recent turns that fit] [new question]
 * so switching providers (or hitting a context limit) never breaks the thread.
 */
export function planContext(args: {
  system: string;
  firstUser: NormMessage;
  summary?: { text: string; upToSeq: number } | null;
  turns: ChatTurn[];
  question: string;
  budget: ContextBudget;
}): ContextPlan {
  const { system, firstUser, summary, turns, question, budget } = args;
  const cap = usableTokens(budget);
  const fixed = estimateTokens(system) + messageTokens(firstUser) + estimateTokens(question) + 6;
  const sumTokens = summary ? estimateTokens(summary.text) + 12 : 0;
  const covered = summary ? summary.upToSeq : -1; // seq 0 = the lesson itself
  const live = turns.filter((t) => t.seq > covered);
  let room = cap - fixed - sumTokens;
  const kept: ChatTurn[] = [];
  for (let i = live.length - 1; i >= 0; i--) {
    const t = estimateTokens(t_(live[i])) + 6;
    if (room - t < 0) break;
    room -= t;
    kept.unshift(live[i]);
  }
  // keep alternation clean: history after the source must start with an assistant turn
  while (kept.length && kept[0].role === "user" && kept.length > 0) {
    // a leading user turn would follow our synthetic assistant/first-user message: drop it
    kept.shift();
  }
  const dropped = live.filter((t) => !kept.includes(t));
  const messages: NormMessage[] = [firstUser];
  if (summary && summary.text.trim())
    messages.push({ role: "assistant", text: `(Summary of the earlier conversation)\n${summary.text.trim()}` });
  else if (!kept.length || kept[0].role !== "assistant") {
    /* no summary and no assistant turn yet */
  }
  let lastRole: "user" | "assistant" = messages[messages.length - 1].role;
  for (const t of kept) {
    if (t.role === lastRole) {
      // merge consecutive same-role turns to keep strict alternation (Anthropic requirement)
      const prev = messages[messages.length - 1];
      messages[messages.length - 1] = { ...prev, text: `${prev.text}\n\n${t.content}` };
    } else messages.push({ role: t.role, text: t.content });
    lastRole = t.role;
  }
  if (lastRole === "user") {
    const prev = messages[messages.length - 1];
    messages[messages.length - 1] = { ...prev, text: `${prev.text}\n\n${question}` };
  } else messages.push({ role: "user", text: question });
  const est = estimateTokens(system) + messages.reduce((a, m) => a + messageTokens(m), 0);
  return {
    messages,
    toSummarize: dropped,
    needsCompaction: dropped.length > 0,
    tooLarge: fixed + sumTokens > cap,
    estimatedTokens: est,
    keptTurns: kept.length,
  };
}
const t_ = (t: ChatTurn) => t.content;

export const SUMMARY_SYSTEM =
  "You compress a tutoring conversation so it can continue with limited context. Be faithful and compact. Never add facts that were not in the conversation.";

export function buildCompactionRequest(prevSummary: string | undefined, turns: ChatTurn[], language?: string) {
  const body = turns.map((t) => `${t.role === "user" ? "STUDENT" : "TUTOR"}: ${t.content}`).join("\n\n");
  const text = `Update the running summary of this study conversation${language ? ` (write it in ${language})` : ""}.
Keep: the student's goals and preferences (language, level, style), the key points already taught or answered, decisions made, and open questions. Drop pleasantries and repetition. Maximum 350 words. Plain text with short bullet points.

${prevSummary ? `Existing summary:\n${prevSummary}\n\n` : ""}New turns to fold in:\n${body}`;
  return { system: SUMMARY_SYSTEM, messages: [{ role: "user" as const, text }], stream: false, temperature: 0.2, maxOutputTokens: 700 };
}

/* ------------------------------- chunking ------------------------------- */

export interface Chunk { pages: SourcePage[]; partial: boolean }

/**
 * Split pages into consecutive chunks that each fit `maxTokens`. A single page
 * larger than the budget is split on paragraph boundaries (flagged partial).
 */
export function planChunks(pages: SourcePage[], maxTokens: number): Chunk[] {
  const chunks: Chunk[] = [];
  let cur: SourcePage[] = [], used = 0;
  const flush = () => { if (cur.length) chunks.push({ pages: cur, partial: false }); cur = []; used = 0; };
  for (const p of pages) {
    const t = estimateTokens(p.text) + 12;
    if (t > maxTokens) {
      flush();
      const paras = p.text.split(/\n{2,}|(?<=[.!?؟])\s+/);
      let buf = "";
      for (const para of paras) {
        if (estimateTokens(buf + para) > maxTokens && buf) { chunks.push({ pages: [{ ...p, text: buf }], partial: true }); buf = ""; }
        buf += (buf ? "\n\n" : "") + para;
      }
      if (buf) chunks.push({ pages: [{ ...p, text: buf }], partial: true });
      continue;
    }
    if (used + t > maxTokens) flush();
    cur.push(p); used += t;
  }
  flush();
  return chunks;
}

export function sourceTokens(pages: SourcePage[]): number {
  return pages.reduce((a, p) => a + estimateTokens(p.text) + 12 + (p.image ? 900 : 0), 0);
}
