"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAi } from "./aiContext";
import { acquirePdfDoc } from "@/ai/pdfRegistry";
import { capturePageForBridge } from "@/ai/pdfExtract";
import { BUILTIN_TEMPLATES, builtinsFor } from "@/ai/templates";
import { bridgeQuizDifficultySummary, parseBridgeQuiz, validateBridgeLesson } from "@/ai/bridge";
import { pageResultGroupId } from "@/ai/pageGroups";
import { resolveBridgeImportTarget } from "@/ai/bridgeTarget";
import { readSystemClipboardText } from "@/lib/clipboardText";
import * as store from "@/db/ai";
import { Btn, Modal } from "./ui";

const EXTERNAL_INSTRUCTIONS = `# MARGYN AI Bridge — External AI execution instructions

You are completing an educational generation task exported from MARGYN, a desktop learning application. This ZIP contains source material captured from the selected PDF page(s), the exact specialized master prompt selected in MARGYN, and a generation-context snapshot.

Read all relevant package files, identify the requested task, and follow the specialized master prompt exactly. The specialized master prompt takes precedence over generic assumptions or default response styles. Do not treat this ZIP as a document to summarize. Execute the educational task described by the specialized prompt.

Use SOURCE_CONTENT/extracted_text.md as the source text and inspect every page image in SOURCE_CONTENT/images/ as part of the same source document pages. Do not invent facts that are absent from the source. Use PROMPTS/GENERATION_CONTEXT.json for learner and generation settings. If the specialized prompt contains recognized placeholders such as {{language}}, {{student_name}}, {{depth}}, {{response_length}}, {{question_count}}, {{difficulty}}, or {{exam_style}}, resolve them only from the matching values in GENERATION_CONTEXT.json; never invent missing values. Preserve the specialized prompt requirements and do not replace it with a generic task. Use SOURCE_CONTENT/page_metadata.json to map every page image to its original PDF page number.

## Critical output contract — single page vs multiple pages

Read \`document.pageCount\` (and \`document.pages\`) in PROMPTS/GENERATION_CONTEXT.json and OUTPUT_CONTRACT/expected_output_schema.json before answering.

### Lesson package
- **One selected page:** Return the complete lesson as clean educational Markdown (headings, lists, tables, math, inline code as needed). Place the **entire** lesson body inside **one** copyable fenced block tagged \`lesson\` so the chat UI shows a one-click Copy control. The fence is a delivery frame only — content inside is normal lesson Markdown, not source code. Do not put JSON in the lesson. Do not ask the user to restate the task.
- **Two or more selected pages:** Do **not** merge pages into one essay. For **each** selected PDF page, in ascending page order, emit a short heading \`## Page N\` (N = the real PDF page number) followed by **one** dedicated copyable fenced block tagged \`lesson\` that contains **only** that page's lesson. Every selected page must appear exactly once; never omit a page. Preserve Markdown quality inside each block.

### Quiz package
- Always return **valid Quiz JSON** matching OUTPUT_CONTRACT/expected_output_schema.json (zero-based correctIndex, explanations per contract).
- **Always** wrap each JSON payload in a fenced code block tagged \`json\` so it is one-click copyable. Never return bare JSON as plain chat text. Never wrap the JSON in Markdown commentary outside the fence.
- **One selected page:** Exactly **one** \`json\` fence containing the full quiz object for that page. Set \`sourcePages\` on every question to that page number.
- **Two or more selected pages:** Emit **one separate \`json\` fence per selected page**, in ascending page order. Immediately before each fence put a short heading \`## Page N\`. Each JSON object is a self-contained quiz for that page only (questions for that page, \`sourcePages\` matching N). Include every selected page once; do not merge all pages into a single JSON object.

Do not ask the user to explain this package again. Return only the finished educational content in the formats above.`;

const LESSON_SCHEMA = {
  format: "Copyable Markdown lesson blocks",
  response: {
    singlePage: "One fenced block tagged `lesson` containing the full lesson Markdown for the sole selected page. Inside the fence: clean educational Markdown only (not JSON, not a second outer fence).",
    multiPage: "For each selected page in ascending order: a `## Page N` heading, then one fenced block tagged `lesson` with only that page's lesson Markdown. One block per page; no merged essay.",
  },
  preserve: ["headings", "subheadings", "lists", "tables", "code blocks", "mathematical expressions", "inline formatting"],
  copyability: "The `lesson` fence is required so the host chat UI exposes a Copy control. Treat it as a delivery frame, not as source code.",
};

const QUIZ_SCHEMA = (includeExplanations: boolean) => ({
  title: "Optional Quiz title",
  questions: [{
    question: "Question text", type: "multiple_choice | true_false | short_answer | conceptual | definition | application | scenario | comparison | calculation | essay",
    format: "mcq | tf | open", difficulty: "easy | normal | hard | very_hard | expert",
    choices: ["Option A", "Option B", "Option C", "Option D"], correctIndex: 0, answerTrue: true,
    answer: "Model answer for open questions", keyPoints: ["Key point"], explanation: includeExplanations ? "Why the answer is correct" : "", sourcePages: [1], evidence: "Supporting source evidence",
  }],
  delivery: {
    singlePage: "Exactly one fenced `json` code block with the full quiz object. Never bare JSON without a fence.",
    multiPage: "One `## Page N` heading + one fenced `json` block per selected page, ascending order. Each object is page-local; do not merge pages into one JSON.",
  },
  rules: [
    "ALWAYS place Quiz JSON inside a markdown fence tagged json so it is one-click copyable.",
    "For mcq, use correctIndex as one zero-based integer into choices (0=A, 1=B, 2=C, 3=D).",
    "For tf, answerTrue must be a boolean.",
    "For open, answer must be a non-empty model answer.",
    "Every question requires question, type, format and difficulty.",
    includeExplanations ? "Every question requires a non-empty explanation." : "Explanations are disabled in MARGYN settings; return explanation as an empty string.",
  ],
});

type BridgeContext = { promptId?: string; promptBody?: string; promptName?: string; settings?: Record<string, unknown> };
function unwrap<T>(value: any): T {
  if (value?.ok === false) throw new Error(value?.error?.message || "The AI Bridge operation failed.");
  return (value?.data ?? value) as T;
}

type ImportPreview = {
  kind: "lesson" | "quiz";
  heading: string;
  summary: string;
};

// One export/import at a time for the whole window, even if the panel remounts.
let bridgeBusy = false;

export function AiBridgeController() {
  const ai = useAi();
  const [contexts, setContexts] = useState<Record<string, BridgeContext>>({});
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const importPreviewResolve = useRef<((accepted: boolean) => void) | null>(null);
  const exportSessions = useRef<Record<string, { filePath: string; fileName: string; page: number; pages: number[]; packagePath: string; createdAt: number; context?: BridgeContext }>>({});
  const persistSessions = () => {
    try { localStorage.setItem("margyn_ai_bridge_sessions_v1", JSON.stringify(exportSessions.current)); } catch { /* local persistence is best-effort */ }
  };

  const askImportConfirm = (preview: ImportPreview): Promise<boolean> =>
    new Promise((resolve) => {
      importPreviewResolve.current = resolve;
      setImportPreview(preview);
    });

  const closeImportPreview = useCallback((accepted: boolean) => {
    const resolve = importPreviewResolve.current;
    importPreviewResolve.current = null;
    setImportPreview(null);
    resolve?.(accepted);
  }, []);

  // The dialog itself receives focus, so Enter must explicitly activate its
  // primary action instead of relying on a focused button's browser default.
  useEffect(() => {
    if (!importPreview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      // A focused dialog button (e.g. Cancel) keeps its own native action.
      if ((event.target as HTMLElement | null)?.closest?.('[role="dialog"] button')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeImportPreview(true);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [importPreview, closeImportPreview]);

  // Unmounting with the confirmation open cancels it, which releases the lock.
  useEffect(() => () => { importPreviewResolve.current?.(false); importPreviewResolve.current = null; }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("margyn_ai_bridge_sessions_v1");
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      for (const kind of ["lesson", "quiz"] as const) {
        const session = parsed[kind];
        if (session && typeof session.filePath === "string" && typeof session.fileName === "string" && Number.isSafeInteger(session.page) && session.page > 0 && typeof session.packagePath === "string" && Number.isFinite(session.createdAt) && session.createdAt > Date.now() - 7 * 24 * 60 * 60 * 1000) {
          const pages = Array.isArray(session.pages) && session.pages.every((n: unknown) => Number.isSafeInteger(n) && Number(n) > 0) ? [...new Set(session.pages as number[])].sort((a, b) => a - b) : [session.page];
          exportSessions.current[kind] = { ...session, pages };
        }
      }
    } catch { /* malformed or unavailable browser storage is ignored safely */ }
  }, []);

  useEffect(() => {
    const onContext = (event: Event) => {
      const detail = (event as CustomEvent<{ kind: "lesson" | "quiz"; context: BridgeContext }>).detail;
      if (detail?.kind && detail.context) setContexts((old: Record<string, BridgeContext>) => ({ ...old, [detail.kind]: detail.context }));
    };
    const onAction = (event: Event) => {
      const action = (event as CustomEvent<string>).detail;
      event.preventDefault(); // acknowledge to AiPanelHost
      if (action === "export-lesson") void exportPackage("lesson");
      if (action === "export-quiz") void exportPackage("quiz");
      if (action === "import-lesson") void importContent("lesson");
      if (action === "import-quiz") void importContent("quiz");
    };
    window.addEventListener("margyn-ai-bridge-context", onContext as EventListener);
    window.addEventListener("margyn-ai-bridge-action", onAction as EventListener);
    window.setTimeout(() => window.dispatchEvent(new CustomEvent("margyn-ai-bridge-ready")), 0);
    return () => {
      window.removeEventListener("margyn-ai-bridge-context", onContext as EventListener);
      window.removeEventListener("margyn-ai-bridge-action", onAction as EventListener);
    };
  });

  const exportPackage = async (kind: "lesson" | "quiz") => {
    if (bridgeBusy) {
      ai.notify("An export or import is already in progress. Please wait…", "bad");
      return;
    }
    if (!ai.filePath || !ai.isPdf) { ai.notify("Open a PDF document before exporting an AI Bridge package.", "bad"); return; }
    bridgeBusy = true;
    try {
      // Start the Windows STA clipboard worker while PDF pages are being captured.
      // This removes PowerShell cold-start from the critical path to copying the ZIP.
      void window.electronAPI?.aiBridgePrewarmClipboard?.().catch(() => {});
      ai.notify(`Preparing ${kind} package…`);
      const lease = await acquirePdfDoc(ai.filePath);
      try {
        if (ai.source.mode === "text") throw new Error("AI Bridge export requires a PDF source. Select This page or Pages… in the Source section.");
        const sourceSelection = ai.resolvePages();
        if (sourceSelection.error) throw new Error(sourceSelection.error);
        const pages = [...new Set(sourceSelection.pages)].sort((a, b) => a - b);
        if (!pages.length) throw new Error("Select at least one PDF page before exporting.");
        const invalidPage = pages.find((page) => !Number.isSafeInteger(page) || page < 1 || page > lease.doc.numPages);
        if (invalidPage) throw new Error(`Selected page ${invalidPage} is outside this PDF (1–${lease.doc.numPages}). Move the relative range or select valid page numbers.`);
        if (pages.length > 400) throw new Error("AI Bridge supports up to 400 pages per package. Split this document into smaller ranges.");
        const context = contexts[kind] || {};
        const template = (ai.templates[kind] || []).find((t) => t.id === ai.settings.defaultTemplate[kind]) || builtinsFor(kind)[0] || BUILTIN_TEMPLATES.find((t) => t.kind === kind);
        const promptBody = context.promptBody || template?.body;
        if (!promptBody) throw new Error(`No ${kind} master prompt is available.`);
        const capturedPages: Array<{ page: number; text: string; image: string; width: number; height: number }> = new Array(pages.length);
        let estimatedPackageBytes = 0;
        let done = 0;
        const capture = async () => {
          for (let index = 0; index < pages.length; index++) {
            const page = pages[index];
            // Keep rasterization deliberately conservative for low-power laptops.
            // One capture lane below bounds peak canvas/decoder memory; JPEG is already
            // compressed, so the ZIP writer does not spend CPU recompressing it.
            const { text, image } = await capturePageForBridge(lease.doc, ai.filePath!, page, { maxDim: 1400, quality: 0.78 });
            const imageBytes = Math.floor(image.data.length * 0.75);
            const textBytes = new TextEncoder().encode(text).length;
            if (imageBytes > 12_000_000) throw new Error(`Rendered image for PDF page ${page} exceeds the 12 MB per-file package limit.`);
            estimatedPackageBytes += imageBytes + textBytes;
            if (estimatedPackageBytes > 22_000_000) throw new Error("This page selection is too large for one AI Bridge ZIP (24 MB maximum). Export a smaller page range.");
            // The combined capture reuses one PageProxy for text and image and
            // returns original PDF-point dimensions without another page fetch.
            const dimensions = { width: image.pageWidth || 0, height: image.pageHeight || 0 };
            if (!text.trim() && !image.data) throw new Error(`Page ${page} contains no readable text or renderable image.`);
            capturedPages[index] = { page, text, image: image.data, ...dimensions };
            done++;
            if (done === 1 || done % 3 === 0 || done === pages.length) {
              ai.notify(`Preparing ${kind} package… ${done}/${pages.length} pages`);
              void window.electronAPI?.aiBridgePrewarmClipboard?.().catch(() => {});
            }
            // Let input, layout, and other app work run between expensive pages.
            await new Promise((resolve) => window.setTimeout(resolve, 0));
          }
        };
        // A single page is rendered at a time. This minimizes CPU spikes and
        // avoids multiple large PDF canvases competing for RAM/GPU memory.
        await capture();
        const firstPage = pages[0];
        const generation = {
          packageVersion: "1.1.0", generationType: kind,
          document: { name: ai.fileName, pages, pageCount: pages.length, totalPages: lease.doc.numPages, selection: pages.length === lease.doc.numPages ? "all" : pages.length === 1 ? "single" : "selected" },
          prompt: { id: context.promptId || template?.id || "active-workspace-prompt", name: context.promptName || template?.name || "Active prompt", source: "MARGYN active workspace prompt" },
          settings: context.settings || (kind === "lesson" ? { language: ai.settings.language, learner: ai.settings.lessonDefaults } : { language: ai.settings.quizDefaults.language, quiz: ai.settings.quizDefaults }),
          capturedAt: new Date().toISOString(),
        };
        const includeExplanations = kind === "quiz" ? context.settings?.includeExplanations !== false : true;
        const multiPage = pages.length > 1;
        const pageList = pages.join(", ");
        const lessonOutputRule = multiPage
          ? `Multi-page Lesson: for each of pages [${pageList}] in ascending order emit "## Page N" then one fenced block tagged lesson with only that page's Markdown. Never merge pages into one block.`
          : `Single-page Lesson: one fenced block tagged lesson containing the full lesson Markdown for page ${pages[0]}.`;
        const quizOutputRule = multiPage
          ? `Multi-page Quiz: for each of pages [${pageList}] in ascending order emit "## Page N" then one fenced json block with a self-contained quiz for that page only. Never merge pages into one JSON object. Always use json fences for copyability.`
          : `Single-page Quiz: exactly one fenced json block with the full quiz for page ${pages[0]}. Always use a json fence (never bare JSON).`;
        const expectedSchema = kind === "lesson"
          ? { ...LESSON_SCHEMA, sourcePages: pages, pageCount: pages.length, mode: multiPage ? "multi-page" : "single-page", rule: lessonOutputRule }
          : { ...QUIZ_SCHEMA(includeExplanations), sourcePages: pages, pageCount: pages.length, mode: multiPage ? "multi-page" : "single-page", rule: quizOutputRule };
        const readmeExpected = kind === "lesson"
          ? (multiPage
            ? `Expected AI reply: one "## Page N" + one copyable \`\`\`lesson\`\`\` block per selected page (${pageList}).`
            : `Expected AI reply: one copyable \`\`\`lesson\`\`\` block with the full lesson for page ${pages[0]}.`)
          : (multiPage
            ? `Expected AI reply: one "## Page N" + one copyable \`\`\`json\`\`\` quiz block per selected page (${pageList}).`
            : `Expected AI reply: one copyable \`\`\`json\`\`\` block with the full quiz for page ${pages[0]}.`);
        const files = [
          { name: "README_FIRST.md", content: `# MARGYN AI Bridge

Task: ${kind.toUpperCase()} generation

Source: ${ai.fileName}
Pages: ${pageList} (${pages.length} page${pages.length === 1 ? "" : "s"})
Mode: ${multiPage ? "multi-page (separate deliverable per PDF page)" : "single-page"}

1. Attach this ZIP to ChatGPT, Claude, Gemini, Grok, or another capable AI.
2. Ask it to read and execute EXTERNAL_AI_INSTRUCTIONS.md (and OUTPUT_CONTRACT/expected_output_schema.json).
3. ${readmeExpected}
4. Copy each block and return to MARGYN; press Ctrl+Shift+${kind === "lesson" ? "L" : "Q"} to import.

The active specialized prompt is authoritative. The ZIP is saved in MARGYN and copied to the system clipboard as a file for direct pasting into your external AI chat.
` },
          { name: "EXTERNAL_AI_INSTRUCTIONS.md", content: EXTERNAL_INSTRUCTIONS },
          { name: "PROMPTS/SPECIALIZED_MASTER_PROMPT.md", content: promptBody },
          { name: "PROMPTS/GENERATION_CONTEXT.json", content: JSON.stringify(generation, null, 2) },
          { name: "SOURCE_CONTENT/extracted_text.md", content: capturedPages.map((item) => `\n\n---\n\n# ${ai.fileName} — page ${item.page} of ${lease.doc.numPages}\n\n${item.text || "No selectable text layer was found. Use the corresponding rendered page image; OCR may be required."}`).join("\n") },
          { name: "SOURCE_CONTENT/page_metadata.json", content: JSON.stringify({ ...generation.document, pages: capturedPages.map(({ page, width, height }) => ({ page, image: { file: `images/page-${String(page).padStart(4, "0")}.jpg`, mime: "image/jpeg", encoding: "base64", width, height, unit: "pdf-points" } })) }, null, 2) },
          ...capturedPages.map((item) => ({ name: `SOURCE_CONTENT/images/page-${String(item.page).padStart(4, "0")}.jpg`, content: item.image, encoding: "base64" as const })),
          { name: "OUTPUT_CONTRACT/expected_output_schema.json", content: JSON.stringify(expectedSchema, null, 2) },
        ];
        // The ZIP file descriptors now own the image payloads. Drop the capture
        // array's duplicate references before the IPC transfer to reduce peak RAM.
        for (const item of capturedPages) item.image = "";
        const manifest = { format: "MARGYN_AI_BRIDGE", version: "1.1.0", generationType: kind, document: generation.document, files: files.map((item) => item.name).concat("manifest.json") };
        files.push({ name: "manifest.json", content: JSON.stringify(manifest, null, 2) });
        // Keep the clipboard worker warm without delaying the ZIP write.
        void window.electronAPI?.aiBridgePrewarmClipboard?.().catch(() => {});
        ai.notify(`Generating, checking and copying the ${kind} ZIP…`);
        if (!window.electronAPI?.aiBridgeSavePackage) throw new Error("AI Bridge export is available in the MARGYN desktop app.");
        const response = unwrap<{ filePath: string; clipboardCopied: boolean; revealed?: boolean; bytes: number }>(await window.electronAPI.aiBridgeSavePackage(files, kind));
        if (response.filePath) {
          exportSessions.current[kind] = { filePath: ai.filePath, fileName: ai.fileName, page: firstPage, pages, packagePath: response.filePath, createdAt: Date.now(), context };
          persistSessions();
          const label = kind === "lesson" ? "Lesson" : "Quiz";
          ai.notify(response.clipboardCopied
            ? `${label} ZIP is ready and copied to the clipboard. Paste it directly into your AI chat.`
            : response.revealed
              ? `${label} ZIP is ready. Windows’ clipboard is busy, so its folder was opened: drag the ZIP into your AI chat.`
              : `${label} ZIP is ready at ${response.filePath}. Windows’ clipboard is busy, so attach the file from there.`, "ok");
        }
      } finally { lease.release(); }
    } catch (error) { ai.notify(error instanceof Error ? error.message : "Could not export AI Bridge package.", "bad"); }
    finally { bridgeBusy = false; }
  };

  /**
   * External AI Import — fully local, provider-independent path.
   * Never touches Providers, API keys, models, HTTP, or the generation engine.
   * Clipboard → parse → preview → store in the main AI database only.
   */
  const importContent = async (kind: "lesson" | "quiz") => {
    if (bridgeBusy) {
      ai.notify("An export or import is already in progress. Please wait…", "bad");
      return;
    }
    if (!ai.filePath || !ai.isPdf) {
      ai.notify("Open a PDF document so the imported content can be attached to a page.", "bad");
      return;
    }
    // Freeze the actual reader target at the moment the user invokes Import.
    // Clipboard reads and confirmation can take time; a stale saved export session
    // must never redirect an import to its first page (often page 1).
    const targetFilePath = ai.filePath;
    const targetFileName = ai.fileName;
    const currentPageAtInvocation = ai.currentPage;
    bridgeBusy = true;
    try {
      ai.notify("Reading clipboard…");
      const text = await readSystemClipboardText();
      if (!text?.trim()) {
        ai.notify("Clipboard is empty. Copy the external AI response first.", "bad");
        return;
      }

      const session = exportSessions.current[kind];
      const matchingSession = session?.filePath === targetFilePath ? session : null;
      // Retain multi-page context only when the page being viewed is actually
      // part of that export. Otherwise the active page wins over stale history.
      const target = resolveBridgeImportTarget(currentPageAtInvocation, matchingSession?.pages);
      const { page, pages, keepExportPageScope } = target;
      const activeContext = (keepExportPageScope ? matchingSession?.context : null) || contexts[kind] || matchingSession?.context || {};
      // Explicit null provider/model — external import must never inherit an active route.
      const base = {
        filePath: targetFilePath,
        fileName: targetFileName || null,
        pages,
        provider: null as string | null,
        model: null as string | null,
        groupId: pageResultGroupId(kind, targetFilePath, pages),
      };

      if (kind === "lesson") {
        ai.notify("Parsing Lesson…");
        const parsed = validateBridgeLesson(text);
        if (parsed.errors.length) throw new Error(parsed.errors.join(" "));
        const accepted = await askImportConfirm({
          kind: "lesson",
          heading: "Import Lesson?",
          summary: `Are you sure you want to import this Lesson into ${targetFileName || "document"}, page ${page}?`,
        });
        if (!accepted) {
          ai.notify("Import cancelled.", "ok");
          return;
        }
        const result = await store.createResult(
          {
            ...base,
            kind: "lesson",
            title: `${targetFileName || "Lesson"} · page ${page}`,
            settings: {
              externalImport: true,
              importFormat: "markdown",
              promptName: activeContext.promptName,
              generationContext: activeContext.settings,
            },
            content: parsed.content,
            meta: {
              anchorPage: page,
              sourceMode: pages.length > 1 ? "range" : "current",
              externalImport: true,
              sourcePages: pages,
              importWarnings: parsed.warnings,
            },
          },
          // External imports are always durable and linked to this document. They
          // are included in .margyn exports whenever project AI export is enabled.
          "saved",
          { durable: true },
        );
        ai.openResult(result.id, "lesson");
        ai.notify(
          parsed.warnings.length
            ? "External Lesson imported (some sections may need review)."
            : "Import completed successfully.",
          "ok",
        );
      } else {
        ai.notify("Parsing Quiz…");
        // Do not pass allowedSourcePages as a hard gate for free-form external paste;
        // only enforce when the response itself claims source pages.
        const parsed = parseBridgeQuiz(text, {
          requireExplanations: activeContext.settings?.includeExplanations !== false,
          allowedSourcePages: keepExportPageScope && pages.length > 1 ? pages : undefined,
        });
        if (!parsed.questions.length) {
          throw new Error(
            parsed.errors.length
              ? `Quiz validation failed:\n${parsed.errors.slice(0, 12).join("\n")}`
              : "No valid questions found in the clipboard content.",
          );
        }
        const accepted = await askImportConfirm({
          kind: "quiz",
          heading: "Import Quiz?",
          summary: `Are you sure you want to import this Quiz into ${targetFileName || "document"}, page ${page}?`,
        });
        if (!accepted) {
          ai.notify("Import cancelled.", "ok");
          return;
        }
        const importedCfg = {
          total: parsed.questions.length,
          language: String(activeContext.settings?.language || ai.settings.quizDefaults.language),
          distribution: bridgeQuizDifficultySummary(parsed.questions),
          types: [...new Set(parsed.questions.map((q) => q.type))],
          choicesCount: 4,
          allowMultiple: false,
          includeExplanations: activeContext.settings?.includeExplanations !== false,
          showAnswers:
            activeContext.settings?.showAnswers === "immediately"
              ? "immediately"
              : ai.settings.quizDefaults.showAnswers,
          analyticalFormat: activeContext.settings?.analyticalFormat === "mcq" ? "mcq" : "open",
          examStyle: String(activeContext.settings?.examStyle || ""),
          focus: String(activeContext.settings?.focus || "External AI import"),
        };
        const result = await store.createResultWithQuestions(
          {
            ...base,
            kind: "quiz",
            title: parsed.title || `${targetFileName || "Quiz"} · page ${page}`,
            settings: {
              externalImport: true,
              importFormat: "structured",
              promptName: activeContext.promptName,
              generationContext: activeContext.settings,
              cfg: importedCfg,
            },
            content: null,
            meta: {
              anchorPage: page,
              sourceMode: pages.length > 1 ? "range" : "current",
              externalImport: true,
              sourcePages: pages,
              importWarnings: parsed.warnings,
              importErrors: parsed.errors,
              needsReview: parsed.needsReview,
            },
          },
          parsed.questions.map((question) => ({
            ...question,
            // A response tied to a previous export may contain page 1 metadata.
            // When importing outside that export's selected page set, normalize
            // every question to the reader page captured for this import.
            sourcePages: keepExportPageScope && question.sourcePages.length
              ? question.sourcePages
              : [page],
          })),
          // External imports are always durable and linked to this document. They
          // are included in .margyn exports whenever project AI export is enabled.
          "saved",
          { durable: true },
        );
        ai.openResult(result.id, "quiz");
        ai.notify(
          parsed.needsReview
            ? `Imported ${parsed.questions.length} question(s). Some sections require review.`
            : "Import completed successfully.",
          "ok",
        );
      }
    } catch (error) {
      // Never surface provider / network messaging on this offline path.
      // Keep the real parse / clipboard reason whenever possible so the user
      // can fix the content; only rewrite clear provider-transport phrasing.
      const message = error instanceof Error ? error.message : "Import failed.";
      const looksLikeProviderTransport =
        /could not reach the provider|provider'?s address|api key|zero-cost|billing.?blocked|firewall allows this service|check that you are online/i.test(
          message,
        );
      const sanitized = looksLikeProviderTransport
        ? "Import failed while reading or parsing the clipboard. External import is fully offline and does not need a provider."
        : message;
      ai.notify(sanitized, "bad");
    } finally {
      bridgeBusy = false;
    }
  };

  return (
    <>
      {importPreview && (
        <Modal
          title={importPreview.heading}
          onClose={() => closeImportPreview(false)}
          compact
          contained
          footer={
            <>
              <Btn variant="ghost" size="sm" onClick={() => closeImportPreview(false)}>
                Cancel
              </Btn>
              <Btn variant="primary" size="sm" onClick={() => closeImportPreview(true)}>
                Confirm import
              </Btn>
            </>
          }
        >
          <p className="text-[12px] leading-relaxed text-[var(--mg-muted)]">{importPreview.summary}</p>
          <p className="mt-2 text-[10px] text-[var(--mg-dim)]">Press Enter to confirm import.</p>
        </Modal>
      )}
    </>
  );
}
