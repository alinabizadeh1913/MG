// Minimal browser environment for component tests (imported FIRST by *.test.tsx).
// jsdom is optional at runtime; scripts/run-tests.js skips this suite when it is absent.
import { JSDOM } from "jsdom";

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: "http://localhost/", pretendToBeVisual: true });
const g = globalThis as any;
for (const k of Object.getOwnPropertyNames(dom.window)) {
  if (k in g || ["window", "document", "self", "top", "parent", "frames", "globalThis", "navigator"].includes(k)) continue;
  try { Object.defineProperty(g, k, { configurable: true, get: () => (dom.window as any)[k], set: (v) => { (dom.window as any)[k] = v; } }); } catch { /* ignore */ }
}
Object.defineProperty(g, "window", { configurable: true, value: dom.window });
Object.defineProperty(g, "document", { configurable: true, value: dom.window.document });
Object.defineProperty(g, "navigator", { configurable: true, value: dom.window.navigator });
g.IS_REACT_ACT_ENVIRONMENT = true;
g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);
(dom.window as any).HTMLElement.prototype.scrollIntoView = () => {};
export const win = dom.window as any;
