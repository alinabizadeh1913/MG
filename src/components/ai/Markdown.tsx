"use client";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { parseInline, parseMarkdown, texToUnicode, type Block, type CalloutKind, type Inline } from "@/ai/markdown";
import { cx } from "./ui";

/** When set, every block in this tree uses this direction (display-only override). */
export const LessonDirContext = React.createContext<"rtl" | "ltr" | null>(null);

const CALLOUT_STYLE: Record<CalloutKind, { label: string; cls: string }> = {
  note: { label: "Note", cls: "border-sky-400/60 bg-sky-400/10" },
  important: { label: "Important", cls: "border-[var(--mg-accent)] bg-[rgb(var(--nm-accent)/0.10)]" },
  definition: { label: "Definition", cls: "border-violet-400/60 bg-violet-400/10" },
  /** Example tracks the active theme accent; text contrast is resolved at render time. */
  example: { label: "Example", cls: "mg-callout-example border-[var(--mg-accent)]" },
  warning: { label: "Warning", cls: "border-amber-400/70 bg-amber-400/10" },
  takeaways: { label: "Key takeaways", cls: "border-[var(--mg-ember)] bg-[rgb(var(--nm-ember)/0.10)]" },
};

/** Relative luminance for WCAG contrast checks (sRGB). */
function relativeLuminance(rgb: [number, number, number]): number {
  const linear = (value: number) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

function readChannels(raw: string, fallback: [number, number, number]): [number, number, number] {
  const values = raw.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
  return values.length >= 3
    ? [values[0], values[1], values[2]]
    : fallback;
}

function blend(foreground: [number, number, number], background: [number, number, number], alpha: number): [number, number, number] {
  return [0, 1, 2].map((i) => Math.round(foreground[i] * alpha + background[i] * (1 - alpha))) as [number, number, number];
}

function useAccentSurface(): { bg: string; border: string; fg: string; label: string } {
  const [surface, setSurface] = useState({
    bg: "var(--nm-accent-soft)",
    border: "var(--nm-accent-border)",
    fg: "rgb(var(--nm-text))",
    label: "rgb(var(--nm-accent-text))",
  });

  useEffect(() => {
    const root = document.documentElement;
    const read = () => {
      const styles = getComputedStyle(root);
      const accent = readChannels(styles.getPropertyValue("--nm-accent"), [43, 82, 130]);
      const panel = readChannels(styles.getPropertyValue("--nm-panel"), [253, 252, 248]);
      const bodyInk = readChannels(styles.getPropertyValue("--nm-text"), [28, 34, 46]);
      const accentInk = readChannels(styles.getPropertyValue("--nm-accent-text"), accent);
      // The card is only a 10% accent tint over the actual surface. Choose
      // the label against THIS composite, not against the raw accent swatch.
      const compositedSurface = blend(accent, panel, 0.10);
      const readableLabel = contrastRatio(accentInk, compositedSurface) >= 4.5
        ? accentInk
        : bodyInk;
      setSurface({
        bg: `rgb(${compositedSurface[0]} ${compositedSurface[1]} ${compositedSurface[2]})`,
        border: `rgb(${accent[0]} ${accent[1]} ${accent[2]} / 0.48)`,
        fg: `rgb(${bodyInk[0]} ${bodyInk[1]} ${bodyInk[2]})`,
        label: `rgb(${readableLabel[0]} ${readableLabel[1]} ${readableLabel[2]})`,
      });
    };

    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["data-mode", "data-accent"] });
    window.addEventListener("margyn-theme-change", read);
    return () => {
      observer.disconnect();
      window.removeEventListener("margyn-theme-change", read);
    };
  }, []);

  return surface;
}

/** Detect dominant script so the whole lesson can default to RTL when needed. */
function detectDir(text: string): "rtl" | "ltr" {
  const sample = text.slice(0, 1200);
  let rtl = 0;
  let ltr = 0;
  for (const ch of sample) {
    const code = ch.codePointAt(0) ?? 0;
    // Arabic / Persian / Hebrew blocks
    if (
      (code >= 0x0590 && code <= 0x05ff) ||
      (code >= 0x0600 && code <= 0x06ff) ||
      (code >= 0x0750 && code <= 0x077f) ||
      (code >= 0x08a0 && code <= 0x08ff) ||
      (code >= 0xfb50 && code <= 0xfdff) ||
      (code >= 0xfe70 && code <= 0xfeff)
    ) {
      rtl++;
    } else if (
      (code >= 0x0041 && code <= 0x005a) ||
      (code >= 0x0061 && code <= 0x007a)
    ) {
      ltr++;
    }
  }
  return rtl > ltr * 0.55 ? "rtl" : "ltr";
}

const InlineText = memo(function InlineText({ text }: { text: string }) {
  const forceDir = React.useContext(LessonDirContext);
  const parts = useMemo<Inline[]>(() => parseInline(text), [text]);
  const inlineDir = (fallback: "ltr" | "rtl" | "auto") => forceDir ?? fallback;
  return (
    <>
      {parts.map((p, i) => {
        switch (p.t) {
          case "b":
            return (
              <strong key={i} className="font-semibold text-[var(--mg-text)]">
                {p.v}
              </strong>
            );
          case "i":
            return <em key={i}>{p.v}</em>;
          case "code":
            return (
              <code
                key={i}
                dir={inlineDir("ltr")}
                className="mx-0.5 inline-block rounded-md bg-[var(--mg-surface-2)] px-1.5 py-0.5 font-mono text-[0.86em] leading-none text-[var(--mg-text)]"
              >
                {p.v}
              </code>
            );
          case "math":
            return (
              <span
                key={i}
                dir={inlineDir("ltr")}
                className="mx-0.5 whitespace-nowrap rounded-md bg-[var(--mg-surface-2)] px-1.5 py-0.5 font-serif italic text-[var(--mg-text)]"
                title={p.v}
              >
                {texToUnicode(p.v)}
              </span>
            );
          default:
            return <React.Fragment key={i}>{p.v}</React.Fragment>;
        }
      })}
    </>
  );
});

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const CodeBlock = memo(function CodeBlock({ lang, text }: { lang?: string; text: string }) {
  const forceDir = React.useContext(LessonDirContext);
  const codeDir = forceDir ?? "ltr";
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onCopy = useCallback(async () => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }, [text]);

  return (
    <pre
      dir={codeDir}
      className="mg-code-block group relative my-4 overflow-x-auto rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)] p-3.5 pt-9 text-[12.5px] leading-relaxed shadow-sm"
      style={{ direction: codeDir, unicodeBidi: "isolate" }}
    >
      <div className="absolute start-3 top-2.5 flex items-center gap-2">
        {lang ? (
          <span className="mg-code-lang text-[10px] font-semibold uppercase tracking-wide text-[var(--mg-muted)]">
            {lang}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => void onCopy()}
        aria-label={copied ? "Copied" : "Copy code"}
        title={copied ? "Copied" : "Copy code"}
        className={cx(
          "mg-code-copy absolute end-2 top-1.5 inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium transition-colors",
          copied ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-500" : "",
        )}
      >
        {copied ? <Check size={12} strokeWidth={2.4} /> : <Copy size={12} strokeWidth={2.2} />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
      <code className="mg-code-text font-mono text-[var(--mg-text)]">{text}</code>
    </pre>
  );
});

const ExampleCallout = memo(function ExampleCallout({ dir, text, label }: { dir: "rtl" | "ltr" | "auto"; text: string; label: string }) {
  const accent = useAccentSurface();
  return (
    <blockquote
      dir={dir}
      className="mg-callout-example my-4 rounded-xl border-s-[3px] px-3.5 py-3 text-[14px] leading-[1.85] shadow-[inset_0_1px_0_rgba(255,255,255,.04)]"
      style={{
        backgroundColor: accent.bg,
        borderColor: accent.border,
        color: accent.fg,
      }}
    >
      <div
        className="mb-1.5 text-[11px] font-bold uppercase tracking-wide"
        style={{ color: accent.label }}
      >
        {label}
      </div>
      <div style={{ color: accent.fg }}>
        <InlineText text={text} />
      </div>
    </blockquote>
  );
});

const BlockView = memo(function BlockView({ b, isFirst }: { b: Block; isFirst?: boolean }) {
  const forceDir = React.useContext(LessonDirContext);
  const d = (fallback: "rtl" | "ltr" | "auto" = "auto") => forceDir ?? fallback;

  switch (b.t) {
    case "h": {
      const cls = [
        "",
        // h1
        cx(isFirst ? "mt-0" : "mt-7", "mb-3 text-[18px] font-bold tracking-tight leading-snug"),
        // h2
        cx(isFirst ? "mt-0" : "mt-6", "mb-2.5 text-[16px] font-bold tracking-tight leading-snug"),
        // h3
        cx(isFirst ? "mt-0" : "mt-5", "mb-2 text-[14.5px] font-semibold leading-snug"),
        // h4
        cx(isFirst ? "mt-0" : "mt-4", "mb-1.5 text-[13.5px] font-semibold leading-snug"),
      ][b.level];
      const Tag = (`h${Math.min(b.level + 1, 6)}`) as "h2";
      return (
        <Tag dir={d("auto")} className={cx(cls, "text-[var(--mg-text)]")}>
          <InlineText text={b.text} />
        </Tag>
      );
    }
    case "p":
      return (
        <p
          dir={d("auto")}
          className="my-3 text-[14px] leading-[1.95] text-[var(--mg-muted)] first:mt-0 last:mb-0"
          style={{ textWrap: "pretty" as unknown as undefined }}
        >
          <InlineText text={b.text} />
        </p>
      );
    case "ul":
      return (
        <ul
          dir={d("auto")}
          className="my-3.5 list-disc space-y-2.5 ps-6 marker:text-[var(--mg-accent)]"
        >
          {b.items.map((t, i) => (
            <li key={i} className="ps-1 text-[14px] leading-[1.9] text-[var(--mg-muted)]">
              <InlineText text={t} />
            </li>
          ))}
        </ul>
      );
    case "ol":
      return (
        <ol
          dir={d("auto")}
          start={b.start}
          className="my-3.5 list-decimal space-y-3 ps-6 marker:font-semibold marker:text-[var(--mg-accent)]"
        >
          {b.items.map((t, i) => (
            <li key={i} className="ps-1.5 text-[14px] leading-[1.9] text-[var(--mg-muted)]">
              <InlineText text={t} />
            </li>
          ))}
        </ol>
      );
    case "quote": {
      const c = b.kind ? CALLOUT_STYLE[b.kind] : null;
      if (b.kind === "example") {
        return <ExampleCallout dir={d("auto")} text={b.text} label={c?.label || "Example"} />;
      }
      return (
        <blockquote
          dir={d("auto")}
          className={cx(
            "my-4 rounded-xl border-s-[3px] px-3.5 py-3 text-[14px] leading-[1.85]",
            c ? c.cls : "border-[var(--mg-border)] bg-[var(--mg-surface-2)]",
          )}
        >
          {c && (
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[var(--mg-text)]">
              {c.label}
            </div>
          )}
          <div className="text-[var(--mg-muted)]">
            <InlineText text={b.text} />
          </div>
        </blockquote>
      );
    }
    case "code":
      return <CodeBlock lang={b.lang} text={b.text} />;
    case "math":
      return (
        <div
          dir={d("ltr")}
          className="my-4 overflow-x-auto rounded-xl border border-[var(--mg-border)] bg-[var(--mg-surface-2)] px-4 py-3 text-center font-serif text-[16px] italic text-[var(--mg-text)]"
        >
          {texToUnicode(b.text)}
        </div>
      );
    case "table":
      return (
        <div className="my-4 overflow-x-auto rounded-xl border border-[var(--mg-border)] shadow-sm">
          <table dir={d("auto")} className="w-full border-collapse text-[13px]">
            <thead className="bg-[var(--mg-surface-2)]">
              <tr>
                {b.head.map((h, i) => (
                  <th
                    key={i}
                    className="border-b border-[var(--mg-border)] px-3 py-2 text-start text-[12.5px] font-semibold text-[var(--mg-text)]"
                  >
                    <InlineText text={h} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr
                  key={ri}
                  className="border-b border-[var(--mg-border)] last:border-0 odd:bg-[rgb(var(--nm-text)/0.02)]"
                >
                  {r.map((c, ci) => (
                    <td key={ci} className="px-3 py-2 align-top leading-[1.7] text-[var(--mg-muted)]">
                      <InlineText text={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "hr":
      return <hr className="my-6 border-0 border-t border-[var(--mg-border)] opacity-80" />;
  }
});

/** Renders lesson Markdown. Only the changing (last) block re-renders while streaming. */
export const MarkdownView = memo(function MarkdownView({
  text,
  className,
  forceDir,
}: {
  text: string;
  className?: string;
  /** Override auto script detection — used by the lesson notes RTL/LTR toggle. */
  forceDir?: "rtl" | "ltr" | null;
}) {
  const ctxDir = React.useContext(LessonDirContext);
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  const autoDir = useMemo(() => detectDir(text), [text]);
  const resolved = forceDir ?? ctxDir ?? autoDir;

  return (
    <div
      dir={resolved}
      className={cx(
        "mg-lesson-prose text-[14px] text-[var(--mg-muted)]",
        className,
      )}
      style={{
        textAlign: "start",
        overflowWrap: "anywhere",
        wordBreak: "break-word",
        lineHeight: 1.9,
        letterSpacing: resolved === "rtl" ? "0.01em" : undefined,
        direction: resolved,
        unicodeBidi: "isolate",
      }}
    >
      {blocks.map((b, i) => (
        <BlockView key={i} b={b} isFirst={i === 0} />
      ))}
    </div>
  );
});
