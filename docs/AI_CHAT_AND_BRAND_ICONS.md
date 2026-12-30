# MARGYN AI Chat and brand icons

## AI Chat

The `AI Chat` view is registered directly below `History` in the primary navigation. It reuses the existing AI provider IPC engine, API-key vault and isolated AI database instead of introducing a second credential or network stack.

- Provider and model selection is limited to configured, enabled providers.
- The selected provider/model is stored on each conversation and message.
- Assistant responses stream through the existing `aiGenerate` IPC bridge and can be cancelled.
- Conversation history follows the `conversations` persistence policy in AI Settings; temporary conversations can be promoted to permanent storage when allowed.
- Image uploads are available only when the selected model is positively identified as image-capable. Text attachments are limited to plain text, Markdown, CSV, JSON, XML and log files.
- PDF references are selected from PDFs already open in MARGYN. Page ranges are validated against the selected document. Text pages are extracted as text; scanned pages are rendered and attached as images only for image-capable models.
- Message direction is detected from message content; Persian/Arabic messages are RTL and other messages are LTR. The app's existing font unicode ranges supply Vazirmatn for Persian and Space Grotesk for Latin text.

## Brand and model-company icons

MARGYN serves AI marks locally from `public/ai-icons`; no CDN request is made at runtime. The `@lobehub/icons-static-svg` package is copied into this directory by `scripts/copy-ai-icons.js` during `postinstall` and takes precedence when it contains a matching first-party provider/model mark. The project ZIP also ships a light and dark SVG fallback for every External AI catalog brand, so the catalog remains fully illustrated offline even before the package copy step. Fallback artwork includes its own contrast-safe theme tile.

The resolver distinguishes between the serving gateway and the model maker where a model family is recognized (for example, GPT → OpenAI, Claude → Anthropic, Gemini → Google, Qwen → Alibaba, and Grok → xAI). Provider cards and API-key entries use their own provider brand mark.

Run `npm install` after replacing the project ZIP so the postinstall hook copies the static SVG catalogue locally. If a brand is not present in that catalogue, the component uses its bundled `fallback-<brand>-light.svg` or `fallback-<brand>-dark.svg` asset. Brand aliases in the External AI catalogue point to each service's own identity mark (for example, Gemini, Grok, Claude, and Copilot) rather than always using the parent-company logo.
