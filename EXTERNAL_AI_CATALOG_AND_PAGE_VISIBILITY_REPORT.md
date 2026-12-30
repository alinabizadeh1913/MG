# External AI Catalogue Expansion & Page Visibility Persistence

Date: 2026-12-28

## 1. External AI catalogue

Expanded the built-in External AI catalogue from 14 to 38 international services. The catalogue is maintained in both the renderer and Electron main process so that cards, tab validation, and navigation allow-lists stay in sync.

New providers:

- General assistants: Pi, Dola, Z.ai Chat, MiniMax Agent, LongCat.
- Research and search: Duck.ai, Kagi Assistant, DeepAI Chat.
- Multi-model chat: LMArena, OpenRouter Chat, Venice AI, HIX AI, Monica, Sider, ChatHub, Merlin AI, ChatLLM (Abacus.AI).
- Agents: Genspark AI Chat.
- Companion and character chat: Character.AI, Replika, Nomi, Kindroid, PolyBuzz.
- Creative/story chat: AI Dungeon.

All added services use HTTPS starting URLs. Each provider's initial origin is added to the Electron provider allow-list. The existing account-scoped persistent browser sessions and tab behaviour are unchanged.

BrandIcon resolves provider assets from MARGYN's locally copied Lobe icon catalogue where available. Providers without a packaged brand SVG use a local branded initial/monogram fallback; no remote logo CDN is introduced.

Catalogue selection is curated, not exhaustive. Availability, English-language support, sign-in requirements, free tiers, age restrictions and geographic access are controlled by each provider and may change. Character.AI is included, but its ownership transaction was still expected to close on 2026-12-31 as of this report date.

Known inactive/discontinued standalone services were deliberately not added: Phind was reported shut down in January 2026, and ChatSonic is no longer offered as a standalone chatbot.

## 2. Page Visibility persistence

The expanded/minimized preference is now stored using the existing core SQLite `settings` table (`getSetting` / `setSetting`); no schema migration is required.

The setting key is scoped by:

1. Stable open-tab ID,
2. PDF identity (file path, then PDF fingerprint, then in-memory fallback), and
3. Current PDF page number.

As a result, each tab and page can independently remember whether the Page Visibility strip was expanded or minimized. Switching to another page or tab restores that location's previous preference. A location with no stored preference defaults to expanded. The UI waits for the saved preference to load before showing the strip, avoiding a flash of the previous page's state. Disabling Page Visibility does not erase the saved layout preference.

The tab ID is passed into PdfViewer for both regular reader and split-pane rendering. Split panes therefore keep preferences separate even when they display different tabs at once.

## 3. Files changed

- `src/components/ai/ExternalAiBrowser.tsx`
- `electron/externalAiBrowser.js`
- `src/components/ai/BrandIcon.tsx`
- `src/components/reader/PdfViewer.tsx`
- `src/components/main/AppReader.tsx`
- `tests/external-ai-browser.test.js`
- `tests/study-visibility-fullscreen.test.js`
- `EXTERNAL_AI_CATALOG_AND_PAGE_VISIBILITY_REPORT.md`

The previous External AI fullscreen correction contained in the starting fixed-source archive is preserved.

## 4. Verification

- Focused External AI, UI and Page Visibility tests: **61/61 passed**.
- Full plain-JavaScript test suite: **366/369 passed**. The same three failures were reproduced on the unmodified baseline source: one pre-existing AI Assistant tab-layout assertion and two pre-existing orange-accent contrast assertions. No new full-suite failure was introduced.
- TypeScript/TSX syntax transpilation: **passed** for `ExternalAiBrowser.tsx`, `BrandIcon.tsx`, `PdfViewer.tsx`, and `AppReader.tsx`.
- `node --check`: passed for the changed Electron browser module and both changed test files.

A full TypeScript type-check and production build could not be completed because this source environment does not include the project's installed npm dependencies/type packages (`@types/node`, `@types/react`, `@types/react-dom`, and `esbuild`). No live packaged Electron window was available to validate third-party sign-in flows or visual rendering end-to-end.

## 5. Notes

Some third-party sites may restrict embedded browsers, require a separate account/subscription, or apply region/age checks. These are provider-side restrictions; the app retains its existing secure Electron isolation and origin allow-list.
