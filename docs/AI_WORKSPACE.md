# MARGYN AI Workspace — v1

MARGYN Chat is a provider-adaptive AI workspace. It does not expose a tool merely because a provider is connected: native Search and optional reasoning controls are shown only for model families that the local capability registry explicitly recognises. Unknown model IDs remain usable for ordinary chat, but are not assumed to support special tools.

## Web Search

The composer exposes only routes that are available for the selected model and configured app credentials. Unsupported routes are omitted rather than shown as disabled placeholders. When available, it exposes three routes:

- **Auto** — use model-native Search first only when the selected model is recognised and the user has explicitly acknowledged possible provider-side Search usage. If the provider rejects the native tool before any answer tokens are emitted for a compatibility reason, MARGYN may retry once with Tavily when configured. Authentication, quota, billing, rate-limit and network errors are never treated as compatibility fallbacks.
- **Native** — use the selected provider's hosted Search tool where the adapter and model capability registry support it.
- **External · Tavily** — retrieve source snippets using the separately configured Tavily API key and pass those snippets to the selected model as untrusted reference material.

The Tavily key is stored in the Electron main-process credential vault using `safeStorage` when available. It never crosses the preload bridge to the renderer. If OS-backed secure storage is unavailable, the key is session-only. External search consumes the user's Tavily quota. Provider-native search may consume provider quota or incur charges and cannot be inferred safely from the model's catalogue price; therefore native Search permission is off by default and requires explicit acknowledgement in Chat Settings. This permission is independent of MARGYN's model Free Only policy.

Search sources are normalised to public HTTP(S) URLs, de-duplicated, bounded, stored with the assistant response, and shown as source cards. Regeneration reuses the saved external source set or repeats the native tool route.

## Thinking / Reasoning

The **Think** control is displayed only for recognised model/provider combinations with a configurable reasoning parameter. The user can choose Light, Balanced or Deep; MARGYN maps the choice to the selected adapter's actual API shape (OpenAI `reasoning_effort`, OpenRouter `reasoning.effort`, Gemini `thinkingConfig`, or Anthropic thinking configuration). Models that reason intrinsically show a non-interactive Thinking indicator; ordinary and unknown models do not receive unsupported parameters. OpenRouter model aliases are conservatively matched to known reasoning-capable families. This is a capability hint rather than a guarantee that every provider account/model alias exposes the feature.

## Attachments and references

Chat supports model-compatible images, plain text, Markdown, CSV, JSON, XML, logs, common programming-language source files, and ZIP archives containing supported text/source files. ZIP files are parsed in memory by Electron's main process; no files are extracted to disk and no archive content is executed. The extractor rejects traversal paths, encrypted entries, unsupported encodings, ZIP64/multi-disk archives, suspicious compression ratios, malformed archives and files outside the size/count budgets. Dotfiles and sensitive key, environment, database and keystore extensions are excluded.

PDFs are attached through MARGYN's existing Reference workflow so page selection, PDF text extraction and the global page-image preference remain authoritative. Images are attached only when the selected model advertises vision support.

## Generated files and downloads

When the user explicitly asks for a text/source deliverable, the model may return up to five fenced blocks using the exact marker `margyn-file:<filename.ext>`. MARGYN converts these into downloadable artifact cards. Individual files can be saved using the native Save dialog; multiple files can be packaged into a ZIP; a text artifact can also be rendered as a PDF through a hidden sandboxed Electron window and saved using the native dialog.

This v1 artifact path handles **text-based files** (for example Markdown, code, JSON, CSV, HTML and SVG source). It does not fabricate binary image files or arbitrary binary documents from text. Actual PNG/JPEG generation, or provider-returned binary file artifacts, requires a dedicated provider API/tool adapter and is not implied by a text response. SVG can be delivered as vector source text. PDF export is a MARGYN rendering of text content, not a claim that the model itself returned a binary PDF.

## Security and cost boundaries

- Provider API keys and the Tavily key remain in Electron's main-process vault.
- Web Search snippets are treated as untrusted data and are not allowed to override system instructions.
- External links must be public HTTP(S) URLs; localhost, local names, private-network IPs and URL credentials are rejected before opening.
- Attachments and generated artifacts have strict byte/character/count limits.
- ZIP input is read in memory only, never extracted to the filesystem, and never executed.
- Tavily usage is external to model-token billing. Native provider Search may incur separate provider usage; the user must explicitly acknowledge this before MARGYN sends native Search requests.
- MARGYN's existing Free Only model guard remains in force for model generation; it does not claim to verify every provider's separate tool-billing terms.

## Main implementation files

- `src/ai/capabilities.ts` and `electron/ai/capabilities.js` — shared capability policy (keep in sync).
- `electron/ai/engine.js` — provider-native adapters and Tavily search.
- `electron/ai/keystore.js` — encrypted tool-secret storage.
- `electron/ai/zipText.js` — bounded in-memory ZIP text extraction.
- `electron/ai/artifacts.js` and `src/ai/artifacts.ts` — file packaging and response artifact parsing.
- `electron/ai/ipc.js`, `electron/preload.js`, and `src/types/electron.d.ts` — constrained main-process bridge.
- `src/components/chat/ChatWorkspace.tsx` — Chat controls, sources, attachments and download cards.
