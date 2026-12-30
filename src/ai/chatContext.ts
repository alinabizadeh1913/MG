import { messageTokens, estimateTokens, usableTokens } from "./context";
import type { NormMessage } from "./types";

/** Images from this many of the latest image-bearing messages are resent. */
const IMAGE_MESSAGES_KEPT = 2;
const BLOCK = /\n\n\[(?:PDF Reference|Attached file): [^\]\n]+\]\n/g;

export interface BudgetedHistory { messages: NormMessage[]; omitted: number; estimatedTokens: number }

/** Keep only the latest reply of each user turn (regenerate variants are redundant). */
function latestVariants(history: NormMessage[]): NormMessage[] {
  return history.filter((m, i) => !(m.role === "assistant" && history[i + 1]?.role === "assistant"));
}

/** Replace a reference/file block with a pointer when the identical block is sent again later. */
function dedupeBlocks(history: NormMessage[]): NormMessage[] {
  const seen = new Set<string>();
  const out = history.slice();
  for (let i = out.length - 1; i >= 0; i--) {
    const text = out[i].text;
    const starts = [...text.matchAll(BLOCK)].map((match) => match.index!);
    if (!starts.length) continue;
    const blocks = starts.map((start, b) => text.slice(start, starts[b + 1] ?? text.length));
    for (let b = blocks.length - 1; b >= 0; b--) {
      if (!seen.has(blocks[b])) seen.add(blocks[b]);
      else blocks[b] = `${blocks[b].slice(0, blocks[b].indexOf("]\n") + 1)} (same content as quoted later in this conversation)`;
    }
    out[i] = { ...out[i], text: text.slice(0, starts[0]) + blocks.join("") };
  }
  return out;
}

function dropOldImages(history: NormMessage[]): NormMessage[] {
  let kept = 0;
  const out = history.slice();
  for (let i = out.length - 1; i >= 0; i--) {
    if (!out[i].images?.length) continue;
    if (kept++ < IMAGE_MESSAGES_KEPT) continue;
    const { images, ...rest } = out[i];
    out[i] = { ...rest, text: `${rest.text}\n\n(${images!.length} image(s) sent earlier are not repeated.)` };
  }
  return out;
}

/**
 * Fit chat history into the model window without any extra provider request.
 * The newest message is always sent whole; older turns are dropped oldest-first.
 */
export function budgetChatHistory(
  history: NormMessage[],
  opts: { system: string; contextTokens: number; maxOutputTokens: number; safety?: number },
): BudgetedHistory {
  if (!history.length) return { messages: [], omitted: 0, estimatedTokens: 0 };
  const prepared = dropOldImages(dedupeBlocks(latestVariants(history)));
  const newest = prepared[prepared.length - 1];
  const cap = usableTokens(opts);
  let used = estimateTokens(opts.system) + messageTokens(newest);
  let start = prepared.length - 1;
  while (start > 0 && used + messageTokens(prepared[start - 1]) <= cap) used += messageTokens(prepared[--start]);
  // Providers expect the conversation to open with the user.
  while (start < prepared.length - 1 && prepared[start].role !== "user") used -= messageTokens(prepared[start++]);
  return { messages: prepared.slice(start), omitted: start, estimatedTokens: used };
}

export const OMITTED_NOTE = "\n\nEarlier messages of this conversation were left out to fit the model's limit. Ask the user if you need something from them.";
