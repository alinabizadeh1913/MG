<div align="center">
  <img src="public/logo.png" alt="MARGYN logo" width="112" height="112" />

  # MARGYN

  **A Second Mind for the Page**

  *READ · ASK · LEARN*

  **Desktop PDF workspace · AI-assisted learning · Notes & annotation · Infinite canvas**

  <br />

  | Product | Release | License | Developer |
  |:--|:--:|:--:|:--|
  | MARGYN Desktop | **v10.6.0** | Commercial · Proprietary | **Ali Nabizadeh** |
</div>

---

## Overview

MARGYN is a document-centered reading, annotation, and AI-assisted learning environment for people who want to stay close to the material they are studying. It brings PDF reading, visual note-taking, page-level context, study sessions, and configurable AI tools together in one desktop workspace.

Rather than forcing a learner to move between a PDF reader, a note-taking app, a quiz generator, and a separate chatbot, MARGYN keeps those activities connected to the document and the page being studied.

**The product principle is simple: open a page, work with it, ask about it, and keep learning without losing context.**

## Product direction

MARGYN is designed around four connected workflows:

1. **Read** — open PDFs and work with documents in a focused, multi-tab reader.
2. **Annotate** — mark up pages, add text and notes, and work on blank or infinite canvases.
3. **Learn** — turn selected source material into structured lessons and interactive quizzes.
4. **Ask** — discuss a document with an AI model while keeping page references and source context close at hand.

## Core capabilities

### Document workspace

- Open and read PDF documents in a dedicated desktop reader.
- Keep multiple documents open in tabs and use split-view layouts when comparing material.
- Navigate pages, adjust zoom, and retain document-specific reading state.
- Create blank pages for notes and work on an infinite canvas when a fixed page is not enough.
- Use a local library and recent-document history to return to ongoing work.

### Annotation and visual thinking

- Draw with a freehand pen and highlighter.
- Add text, rectangles, ellipses, lines, and arrows.
- Select, move, and edit supported annotation objects.
- Erase annotations and use region-snipping tools where available.
- Adjust annotation colour and size, and use page-level notes alongside the document.
- Export annotated work as a flattened PDF.

### Study sessions and progress

- Track reading sessions and page progress.
- Review reading activity in the History view.
- Keep document-specific notes, drawings, and session records in the local application database.

### AI study assistant

The AI workspace is integrated into the reader and exposes dedicated areas for:

- **Lesson** — generate structured explanations and study material from selected source pages, using configurable teaching styles, templates, and generation defaults.
- **Quiz** — create question sets from source material, configure difficulty and question formats, and work through an interactive quiz experience.
- **AI Chat** — have ongoing conversations, ask follow-up questions, attach supported material, use provider-adaptive Web Search and Thinking controls, and receive downloadable text/source artifacts.
- **Saved** — revisit saved AI results and study content.
- **Providers** — configure providers, API keys, models, access status, and provider priority.
- **Settings** — manage the learner profile, generation defaults, chat direction, data persistence, and PDF image behaviour.
- **External AI** — open supported AI websites in an embedded browser with user-created, independent accounts. Every External AI account has its own persistent browser session shared by its website tabs; this is separate from the internal API Provider/API-key configuration. Accounts can be switched, renamed, deleted, and cleared individually.

#### PDF-aware AI context

When a PDF reference is selected, MARGYN can extract selectable text from the requested pages and pass it to the chosen model. A global **Send PDF page images to AI** setting is available in AI Assistant settings:

- It is **off by default**.
- When enabled, page images may accompany extracted text for supported vision models (up to the request limit enforced by the application).
- Text-only models can still receive extractable text.
- Scanned or image-only pages require a vision-capable model and image sending to be enabled.

Only send document content to an external AI provider when you are comfortable with that provider processing it. Provider privacy, retention, and training terms are controlled by the provider, not by MARGYN.

#### Adaptive AI Workspace

MARGYN Chat adapts its tool controls to the selected model rather than assuming every model supports the same features. It offers Auto, provider-native and external Tavily Web Search routes; model-specific Thinking controls; vision-aware image attachments; in-memory text/source extraction from ZIP archives; source cards; and downloadable text-based artifacts (individual files, ZIP bundles, or a PDF rendered by MARGYN). Provider-native Search requires explicit cost/quota acknowledgement because tool billing cannot be inferred from model catalogue pricing. See [AI Workspace architecture](docs/AI_WORKSPACE.md) for capability rules, limits and security boundaries.

#### Provider and model connectivity

The provider layer includes adapters for:

- OpenAI
- Google Gemini
- Anthropic Claude
- DeepSeek
- Alibaba Qwen / Model Studio
- OpenRouter
- Groq
- Mistral
- xAI Grok
- Requesty
- Cloudflare Workers AI
- BazaarLink.ai
- Custom OpenAI-compatible endpoints

The provider hub supports model discovery, connection diagnostics, saved provider credentials, model selection, provider priority, and configurable fallback behaviour. Model availability and pricing are provider- and account-dependent; a model appearing in a catalogue does not guarantee that a particular account can access it or use it for free.

#### Cost controls

MARGYN includes a **FREE_ONLY** billing policy as its default mode, with a separate opt-in path for paid usage. The application checks model routes before generation and provides controls for provider switching and fallback priority.

> **Important:** FREE_ONLY is a protective application policy, not a guarantee that an external provider will never charge an account. Providers can change quotas, plans, routing, and pricing; some services do not expose the user's billing tier through their model catalogue. Always verify the selected account's plan and usage limits in the provider's own console.

### Personalisation and interface

- Light and dark appearance modes.
- A multi-colour accent system with **Ink Navy** as the default MARGYN brand accent.
- A dedicated **Brand-Locked** palette for the Home hero, empty Reader welcome state, and first-run Splash screen. These three identity surfaces always use Ink Navy for their buttons, rings, glow, wordmark accents, and decorative highlights, even when another global accent is selected.
- All other application surfaces remain responsive to the user's selected accent. Brand-Locked surfaces still inherit the global Light/Dark appearance so their neutral backgrounds, panels, and text adapt normally.
- Persistent appearance preferences.
- Responsive workspace panels, toolbars, and reader layouts.
- Interface support for right-to-left and left-to-right chat content, including automatic direction detection.

For the implementation contract and scope boundaries of the fixed brand palette, see [`docs/BRAND_COLOR_LOCK.md`](docs/BRAND_COLOR_LOCK.md).

## Project files and exports

MARGYN uses two main export paths:

| Format | Purpose |
|:--|:--|
| **PDF** | Export a readable PDF with the document's annotations flattened into the output. |
| **`.margyn`** | Save a MARGYN project package containing the source document or blank-page state together with associated project data. |

A `.margyn` project can include document-related sessions, drawings, and notes. Saved AI content may also be included when the corresponding project-export option is enabled in AI settings. Temporary or unsaved AI content is not automatically treated as project data.

## Technology stack

MARGYN is built as a desktop application with a web-based renderer.

| Layer | Technologies |
|:--|:--|
| Desktop runtime | Electron |
| Application UI | Next.js, React, TypeScript |
| Styling | Tailwind CSS, CSS custom properties |
| Local data access | SQLite-compatible storage, SQL.js, Drizzle ORM |
| PDF processing | PDF.js, `pdf-lib` |
| Annotation rendering | Canvas-based rendering, `perfect-freehand` |
| AI integration | Provider adapters, streaming generation, PDF text/image context |
| Packaging | electron-builder, NSIS for Windows |

## Architecture at a glance

```text
MG/
├── electron/
│   ├── main.js                 # Desktop lifecycle, windows, files, IPC
│   ├── preload.js              # Restricted renderer bridge
│   └── ai/
│       ├── providers.js        # Provider metadata and capabilities
│       ├── engine.js           # Provider requests, streaming and retries
│       ├── billing.js          # FREE_ONLY / paid-use policy
│       ├── keystore.js         # Main-process credential vault
│       ├── ipc.js              # Validated AI IPC handlers
│       └── aidb.js             # AI database file persistence and recovery
├── src/
│   ├── app/                    # Next.js application entry points
│   ├── components/
│   │   ├── main/               # Main application shell and navigation
│   │   ├── reader/             # PDF, blank-page and infinite-canvas tools
│   │   ├── ai/                 # Lesson, quiz, provider and AI settings UI
│   │   └── chat/               # AI chat workspace
│   ├── ai/                     # Prompting, PDF extraction, context and services
│   ├── db/                     # Core and AI data access layers
│   ├── lib/                    # Theme, crypto, export and utility modules
│   ├── providers/              # React application-level providers
│   └── styles/                 # Global design tokens and component styling
├── public/                     # Runtime public assets
├── build/                      # Desktop and document icons
├── docs/                       # Technical notes and subsystem documentation
├── scripts/                    # Build, test and maintenance scripts
├── tests/                      # Automated test suite
├── README.md
└── LICENSE.md
```

## Getting started

### Prerequisites

- Node.js and npm.
- Windows for the documented Windows x64 installer workflow.
- A working internet connection for dependency installation and remote AI provider calls.
- An API key for an AI provider if you intend to use cloud-based AI features.

### Install dependencies

From the project root (`MG/`):

```bash
npm install
```

The project has a `postinstall` routine that prepares the PDF/WASM assets and Electron build dependencies.

### Run the desktop application in development

```bash
npm run electron:dev
```

This starts the Next.js development server and launches Electron against the local development URL.

To run only the web development server:

```bash
npm run dev
```

### Build the Windows desktop installer

```bash
npm run electron:build:win
```

The Windows packaging configuration targets **x64** and uses the NSIS installer. Build artifacts are configured to be written under:

```text
release/10.6.0/
```

The production Next.js configuration uses static export for the Electron packaging workflow. A successful package build should be verified on the target Windows environment before distribution.

### Run automated tests

```bash
npm test
```

The test runner bundles the TypeScript test files with the project's `esbuild` development dependency and then runs the JavaScript test suite with Node's test runner. The suite covers areas such as AI engine behaviour, provider and billing rules, persistence, database handling, UI logic, and theme contrast.

Other useful commands:

```bash
npm run build       # Build the Next.js application
npm run lint        # Run the configured Next.js lint command
npm run clean       # Remove generated build/test artifacts
npm run count       # Count source lines
```

## Data storage and privacy

MARGYN is designed around local desktop storage for application state. The desktop runtime stores application data under Electron's per-user `userData` directory.

The application maintains separate data layers:

- **Core application database** — reading sessions, drawings, notes, recent files, and application settings.
- **AI database** — AI conversations, saved lessons/quizzes, AI settings, and related records. Its file storage layer supports atomic writes, backups, and recovery handling.
- **Document library and active-document storage** — local document files and working copies managed by the desktop application.
- **Provider credential vault** — live provider credentials are managed in the Electron main process and encrypted with Electron `safeStorage` when operating-system encryption is available. If secure persistence is unavailable, the application may be unable to persist a key securely.

**Personal API key magazine:** the optional key magazine in AI settings is a separate local convenience feature from the encrypted live-provider vault. In the secured desktop build, key values are encrypted through Electron `safeStorage` in the main process; they are decrypted only when the trusted local magazine screen is opened so the user can view, copy, and edit them. The magazine is not the live provider credential store. If operating-system encryption is unavailable, the magazine does not silently fall back to plaintext storage.

MARGYN does not control third-party AI providers. When AI features are used, relevant prompts, extracted PDF text, and—only when enabled and supported—page images are sent to the selected provider. Review each provider's privacy policy, data-retention terms, and billing settings before use.

## Security model and responsible use

- Electron renderer Node.js integration is disabled and context isolation is enabled.
- Privileged desktop operations are exposed through a restricted preload bridge.
- AI provider credentials are handled in the Electron main process rather than being passed to ordinary renderer code.
- Network access to AI providers uses the credentials and endpoints configured by the user.
- Users are responsible for protecting their local account, API credentials, exported project files, and source documents.

No desktop application can protect data from a fully compromised operating system or from a user intentionally exporting or sharing it. Keep MARGYN and its dependencies up to date, protect API keys, and export backups to trusted locations.

## Developer

**Ali Nabizadeh**  
*Freelance Software Engineer · Creator and sole developer of MARGYN*

Areas of focus:

- Software Engineering
- Frontend Development
- Desktop Application Development
- AI Integration
- Prompt Engineering
- IT Fundamentals

MARGYN is a product created by **Ali Nabizadeh**. **MARGYN AI** is product branding within the application; it does not represent a separate corporation or parent company.

## Project status and release notes

This README describes the **MARGYN v10.6.0** project source. Individual AI providers, account tiers, model availability, and quotas can change independently of the application release. Check the provider's official console when validating access or pricing.

Before distributing a release, verify the following on a clean target machine:

- Production build and installer creation.
- Fresh installation and upgrade behaviour.
- PDF and `.margyn` file associations.
- Opening, editing, saving, and exporting a representative project.
- AI provider setup and real requests using the intended account tier.
- API key persistence on the target operating system.
- Light/dark appearances, accent combinations, and RTL/LTR content.

Automated tests are useful safeguards, but they do not replace an end-to-end test of the packaged Electron application and real external provider accounts.

## Third-party software

MARGYN is commercially licensed proprietary software. A valid commercial License Entitlement grants the customer the right to use the Software for permitted personal, professional, educational, and business workflows within the authorized scope. Redistribution, resale, sublicensing, and modification rights are not included unless separately granted in writing. Third-party open-source packages and platform components remain subject to their own copyright notices and license terms; the commercial license in `LICENSE.md` does not replace or override any third-party license.

## License and copyright

MARGYN is **commercial proprietary software**. Commercial use of the application is permitted to customers holding a valid commercial license, within the users, devices, deployment scope, and license term specified by their purchase confirmation, invoice, subscription, license key, or separate written agreement. This commercial-use permission does not include the right to resell, redistribute, sublicense, white-label, or publish the Software or its source code.

Copyright © 2026 **Ali Nabizadeh**. All rights reserved.

See [`LICENSE.md`](LICENSE.md) for the Commercial Software License Agreement and the full terms governing authorized use.



## AI data & memory controls

The AI Assistant settings include separate, typed-confirmation controls for MARGYN-local memory, conversation messages/context, and generated Lesson/Quiz library data. For cloud data, MARGYN only exposes deletion actions where the selected provider has a documented management API (currently OpenAI Files/Vector Stores, Gemini Files/explicit CachedContent, Anthropic Files, and Groq Batch Files). It does not claim to erase generic provider memory, inference logs, billing/rate limits, training data, or retention records. See [docs/AI_DATA_CLEARANCE.md](docs/AI_DATA_CLEARANCE.md) for scopes, safeguards and limitations.

## Semantic Chat Auto-Titles

New conversations receive a concise, model-generated title after the first successful assistant response. The title is generated as hidden metadata in the same completion, so no second API request is made. See [docs/CHAT_AUTO_TITLES.md](docs/CHAT_AUTO_TITLES.md).


## AI Data & Memory Clearance

AI Assistant Settings provides separate, typed-confirmation actions for MARGYN-local memory, conversation context, generated Lesson/Quiz data, the managed document-file cache and its recent-file annotations, the separate active-PDF resume cache, custom prompt templates, and local usage analytics. Provider-side deletion is exposed only for documented file/cache resources supported by the selected provider API. It does not claim to clear generic model memory, inference logs, billing, quotas, rate limits or context-window limits. See [docs/AI_DATA_CLEARANCE.md](docs/AI_DATA_CLEARANCE.md) for provider-specific scope and limitations.
