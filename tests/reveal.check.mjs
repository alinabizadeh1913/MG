import assert from "node:assert";
import { nextLength, visibleMarkdown } from "../src/components/ai/revealCore.ts";
for (const t of ["hi", "word ".repeat(20000), "# A\n\n```js\nx()\n```\n\n|a|b|\n|-|-|\n|1|2|\n", "سلام دنیا ".repeat(50)]) {
  let n = 0, i = 0;
  while (n < t.length) { const m = nextLength(t, n); assert(m > n); n = m; visibleMarkdown(t, n); assert(++i < 20000); }
  assert.strictEqual(visibleMarkdown(t, n), t);
}
assert(visibleMarkdown("```js\nlet a", 8).endsWith("\n```"));
assert.strictEqual(visibleMarkdown("x\n|a|b|", 4), "x\n");
console.log("reveal ok");
