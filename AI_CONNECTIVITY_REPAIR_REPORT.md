# MARGYN AI connectivity repair (26 Dec 2026)

## Fixed
1. Keys saved in the API Key Vault were never assigned, so "Test connection" passed and generation said "not connected". The first key per provider is now its default; stranded keys are repaired (newest one), deliberate unassignment is respected. (keystore.js)
2. Session-only keys (no OS encryption) could not be used for generation. (keystore.js)
3. "Test real response" capped output at 16 tokens, which reasoning models can use up before any text. Now 2048; temperature removed. (ipc.js)
4. Non-streaming requests were aborted after 45 s. Now 3 min. (engine.js)
5. An empty answer caused by the output limit was retried 3 times. Now one clear error. (engine.js)
6. A total timeout during streaming was reported as "Cancelled". (engine.js)
7. Claude 4.5 models with thinking on were sent the 4.6+ "adaptive" format. (engine.js)
8. DeepSeek suggested models were retired 24 Jul 2026; now deepseek-flash and deepseek-v4-pro (api-docs.deepseek.com/updates). A saved old model name must be re-selected.
9. Clearer "no usable key" and "switch provider On" messages.

## Behaviour you might mistake for a bug (unchanged, by design)
- Every provider starts Off.
- Free Only (default) blocks every OpenAI, Anthropic, xAI, DeepSeek, Mistral, Qwen, Cloudflare, Requesty and Custom model except exact verified free routes.

## Open items (not changed)
- BazaarLink suggestions deepseek/deepseek-flash-free and nvidia/nemotron-3.5-lightning-free lack the ":free" suffix the allow-list requires, so Free Only blocks them. Check the exact IDs in BazaarLink's catalogue.
- Cloudflare's docs list no GET /ai/v1/models, so "Test connection" may fail there while generation works (not verified). Use "Test real response".
- Test "Saved library page scope" fails (also before this repair). The test and the paging rule disagree.
- One chat-ordering test in ai-db fails intermittently.
- scripts/patch-electron-builder.js requires C:\eb-mirror archives and 7-Zip in C:\Program Files.

## Verification
- Tests: 281 before (279 pass), 288 after (287 pass; 286 when the intermittent one fails). ai-ui.test.tsx skipped (jsdom not installed). 7 new tests in tests/ai-connectivity.test.js.
- tsc --noEmit: pass. next build, CSP and package-layout checks: pass.
- Windows app (win-unpacked): packaged on Linux, not executed.
- NSIS installer: NOT built (Wine failed). Run `npm run desktop:win` on Windows.
- Live provider calls: none. No API keys were available.
- Providers reviewed: OpenAI, Gemini, Anthropic, DeepSeek, Qwen, OpenRouter, Groq, Mistral, xAI, Requesty, Cloudflare, Custom, BazaarLink. Model IDs and endpoints were checked against current docs only for DeepSeek, BazaarLink (base URL) and Cloudflare.
