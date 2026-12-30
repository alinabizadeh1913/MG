import test from "node:test";
import assert from "node:assert/strict";
import { budgetChatHistory } from "../src/ai/chatContext";

const u = (text: string, images?: any) => ({ role: "user" as const, text, ...(images ? { images } : {}) });
const a = (text: string) => ({ role: "assistant" as const, text });
const big = { system: "s", contextTokens: 100000, maxOutputTokens: 1000 };

test("chat context: newest message is always whole and history opens with the user", () => {
  const history = [u("old " + "x".repeat(4000)), a("y".repeat(4000)), u("mid"), a("ok"), u("NEW " + "z".repeat(3000))];
  const r = budgetChatHistory(history, { system: "s", contextTokens: 3000, maxOutputTokens: 500 });
  assert.equal(r.messages.at(-1)!.text, history.at(-1)!.text);
  assert.equal(r.messages[0].role, "user");
  assert.ok(r.omitted >= 2);
});
test("chat context: repeated PDF block is sent once, regenerate variants once, old images dropped", () => {
  const ref = "\n\n[PDF Reference: bio · Pages 1]\nMITOCHONDRIA TEXT";
  const img = [{ mime: "image/png" as const, data: "QQ==" }];
  const r = budgetChatHistory([u("q1" + ref, img), a("v1"), a("v2"), u("q2", img), a("r"), u("q3" + ref, img)], big);
  assert.equal(r.messages.filter((m) => m.text.includes("MITOCHONDRIA")).length, 1);
  assert.ok(r.messages.at(-1)!.text.includes("MITOCHONDRIA"));
  assert.ok(r.messages[0].text.startsWith("q1\n\n[PDF Reference: bio · Pages 1] (same"));
  assert.equal(r.messages.filter((m) => m.role === "assistant")[0].text, "v2");
  assert.equal(r.messages.filter((m) => m.images).length, 2);
});
test("chat context: different blocks survive in order", () => {
  const t = "q\n\n[Attached file: a.txt]\nAAA\n\n[Attached file: b.txt]\nBBB";
  assert.equal(budgetChatHistory([u(t)], big).messages[0].text, t);
});
