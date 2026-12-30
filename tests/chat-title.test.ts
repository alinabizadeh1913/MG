import test from "node:test";
import assert from "node:assert/strict";
import {
  CHAT_TITLE_SYSTEM_INSTRUCTION,
  createChatTitleStreamFilter,
  extractChatTitleTrailer,
  fallbackChatTitle,
  normaliseChatTitle,
} from "../src/ai/chatTitle";

test("semantic title trailer is extracted and never becomes visible answer text", () => {
  const parsed = extractChatTitleTrailer("Here is how the database works.\n[[MARGYN_TITLE: Database Design and DBMS Basics]]");
  assert.equal(parsed.text, "Here is how the database works.");
  assert.equal(parsed.title, "Database Design and DBMS Basics");
});

test("title trailer preserves Persian titles and removes the private metadata line", () => {
  const parsed = extractChatTitleTrailer("در این پاسخ تفاوت پایگاه داده و DBMS را توضیح می‌دهم.\n[[MARGYN_TITLE: تفاوت پایگاه داده و DBMS]]");
  assert.equal(parsed.text, "در این پاسخ تفاوت پایگاه داده و DBMS را توضیح می‌دهم.");
  assert.equal(parsed.title, "تفاوت پایگاه داده و DBMS");
});

test("stream filter hides the title marker even when every marker fragment is split", () => {
  let visible = "";
  const stream = createChatTitleStreamFilter((delta) => { visible += delta; });
  for (const chunk of ["A clear answer", ".\n[[MARG", "YN_TITLE:", " Database UI", " Design]]"]) {
    stream.push(chunk);
    assert.equal(visible.includes("MARGYN_TITLE"), false);
  }
  const parsed = stream.finish("A clear answer.\n[[MARGYN_TITLE: Database UI Design]]");
  assert.equal(visible, "A clear answer.");
  assert.equal(parsed.title, "Database UI Design");
});


test("stream filter also hides a metadata trailer returned at the start of an empty answer", () => {
  let visible = "";
  const stream = createChatTitleStreamFilter((delta) => { visible += delta; });
  stream.push("[[MARGYN_TIT");
  stream.push("LE: Short Topic]]");
  const parsed = stream.finish("[[MARGYN_TITLE: Short Topic]]");
  assert.equal(visible, "");
  assert.equal(parsed.text, "");
  assert.equal(parsed.title, "Short Topic");
});

test("stream filter flushes ordinary text when the model omits title metadata", () => {
  let visible = "";
  const stream = createChatTitleStreamFilter((delta) => { visible += delta; });
  stream.push("An answer without metadata.");
  const parsed = stream.finish("An answer without metadata.");
  assert.equal(parsed.title, null);
  assert.equal(visible, "An answer without metadata.");
});

test("stream cancellation never leaks an incomplete private title marker", () => {
  let visible = "";
  const stream = createChatTitleStreamFilter((delta) => { visible += delta; });
  stream.push("Useful partial answer.\n[[MARGYN_TIT");
  stream.flushPartial();
  assert.equal(visible, "Useful partial answer.");
  assert.equal(visible.includes("MARGYN_TIT"), false);
});

test("generated title is normalised, bounded and rejects generic labels", () => {
  assert.equal(normaliseChatTitle('  "A focused title."  '), "A focused title");
  assert.equal(normaliseChatTitle("New Conversation"), null);
  assert.ok((normaliseChatTitle("This is a very long title with more words than the sidebar needs to show") || "").length <= 52);
});

test("local fallback is concise and removes polite openers", () => {
  assert.equal(fallbackChatTitle("Please explain how database indexes improve query performance."), "explain how database indexes improve query");
  assert.equal(fallbackChatTitle("لطفاً تفاوت پایگاه داده و DBMS را توضیح بده"), "تفاوت پایگاه داده و DBMS را توضیح بده");
});

test("title generation is part of the existing completion and requests semantic, same-language wording", () => {
  assert.match(CHAT_TITLE_SYSTEM_INSTRUCTION, /same language as the user's message/);
  assert.match(CHAT_TITLE_SYSTEM_INSTRUCTION, /rather than copying the opening words/);
  assert.match(CHAT_TITLE_SYSTEM_INSTRUCTION, /final metadata line/);
});
