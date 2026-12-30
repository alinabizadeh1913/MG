# MARGYN Zero-Cost AI Lock

MARGYN's AI generation path is intentionally fail-closed. In this build, a generation request is accepted only for the exact BazaarLink route and model below:

- Provider type: `Custom (OpenAI-compatible)`
- Base URL: `https://api.bazaarlink.ai/v1`
- Model ID: `qwen/qwen3.7-flash:free`

Any other provider, host, URL variant, model ID, paid model, or unverified free model is rejected in the Electron main process before a generation request is sent. The policy cannot be switched to paid mode, manual free attestations are rejected, and automatic provider fallback is disabled.

## Upstream no-paid-fallback controls

Every generation request to BazaarLink sends:

```http
X-Free-Fallback: false
```

BazaarLink documents this header as preventing a request that has exhausted its free allowance from being routed to paid pricing. Its documented degraded-response marker (`x-bl-free-fallback: daily` or `rpm`) is treated as a hard policy violation. MARGYN also rejects a response that reports another model or a positive `usage.cost`, and buffers BazaarLink streaming output until its model/fallback checks have passed.

Quota / rate / credit stop responses (including 402, 429 and quota-related 403 responses) do not trigger a retry or switch to another provider.

## Setup

1. Create a fresh API key in BazaarLink. Never paste API keys into chats, screenshots, source control, or shared logs.
2. In MARGYN, open AI Assistant → Providers → Custom.
3. Set the Base URL and Model ID exactly as listed above.
4. Save the key, select the exact free route, and set Custom as the main provider.
5. Keep any provider-side paid-tier transition disabled as an additional defence where the dashboard exposes that option.

## Important limitation

A client application cannot control a provider that deliberately ignores its own API contract or misreports usage. MARGYN prevents itself from requesting paid models, sending paid fallbacks, or switching routes, and it sends BazaarLink's documented no-paid-fallback header. It also rejects explicit downgrade / model-substitution / positive-cost evidence. However, only BazaarLink's server can guarantee how its billing system actually settles a request. Use a revocable, spend-capped key where available and inspect the provider's Activity/usage report after an initial test.

The allow-list is intentionally limited to the one exact free route demonstrated by the user. Do not add another model merely because its name contains `free` or a provider catalogue labels it free; verify its current provider-side no-paid-fallback behavior first, then add a dedicated regression test.
