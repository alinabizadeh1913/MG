/**
 * Allow-list sanitizer for stored note HTML. Notes can arrive inside imported
 * project files, so they are untrusted. Parsing happens in an inert document:
 * nothing loads or executes while it is being cleaned.
 */
const TAGS = new Set("a b strong i em u s strike del mark br hr div p span font ul ol li h1 h2 h3 h4 h5 h6 blockquote pre code sub sup table thead tbody tr td th img".split(" "));
const DROP = new Set("script style iframe frame object embed template svg math form input button select textarea meta link base noscript audio video".split(" "));
const ATTRS = new Set(["style", "dir", "align", "color", "size", "face", "colspan", "rowspan", "alt", "width", "height"]);

function cleanStyle(value: string): string {
  return value.split(";").filter((rule) =>
    /^\s*(color|background-color|font-size|font-family|font-weight|font-style|text-decoration(-line)?|text-align|direction)\s*:/i.test(rule) &&
    !/url\(|expression|@|\\/i.test(rule)).join(";");
}

export function sanitizeNoteHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const walk = (parent: Element) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === 3) continue;
      const el = node as Element;
      const tag = el.nodeType === 1 ? el.tagName.toLowerCase() : "";
      if (!tag || DROP.has(tag) || el.namespaceURI !== "http://www.w3.org/1999/xhtml") { el.remove(); continue; }
      walk(el);
      if (!TAGS.has(tag)) { el.replaceWith(...Array.from(el.childNodes)); continue; }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const keep = (tag === "a" && name === "href" && /^(https?:|mailto:)/i.test(attr.value.trim())) ||
          (tag === "img" && name === "src" && /^(data:image\/(png|jpe?g|gif|webp);|blob:)/i.test(attr.value.trim())) ||
          ATTRS.has(name);
        if (!keep) el.removeAttribute(attr.name);
        else if (name === "style") el.setAttribute("style", cleanStyle(attr.value));
      }
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}
