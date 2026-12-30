# External AI Browser in MARGYN

The AI Assistant has an **External AI** tab immediately to the left of Settings. It hosts remote AI websites in Electron `WebContentsView` instances. It is a separate browser workspace and is unrelated to the app's internal API Provider configuration or API keys.

## Included AI websites

ChatGPT, Grok, Claude, Gemini, DeepSeek, Qwen Chat, Microsoft Copilot, Perplexity, Mistral Le Chat, Poe, Meta AI, Kimi, You.com, and HuggingChat. The catalogue is maintained in `electron/externalAiBrowser.js` and mirrored as a renderer fallback in `src/components/ai/ExternalAiBrowser.tsx`.

## External AI accounts

- Users can create any number of named External AI accounts, activate, rename, and delete them.
- An account has an immutable 128-bit random ID. Its editable display name is never used as a storage identifier.
- Each account owns exactly one persistent Electron session partition: `persist:margyn-external-ai-<account-id>`.
- Every AI website tab opened under the same account receives that same Electron `Session`. For example, ChatGPT, Grok, Claude, and Gemini tabs under Account A share Account A's browser profile and sign-in state.
- A different External AI account receives a different persistent partition, so its cookies, tokens, local website data, IndexedDB, cache and authentication state are isolated from every other account.
- Account switching hides inactive native views but retains their WebContents and session. Returning to an account restores its tab set and active tab without intentionally reloading or destroying the background pages.
- Account metadata, tab definitions, tab ordering, active account, and active tab are stored in `external-ai-accounts.json`, with a last-known-good metadata backup. Authentication cookies and website data remain in Chromium's partition storage; they are not serialized into the application JSON file.
- The Home control returns to the current account's AI website chooser without closing its existing tabs. Additional AI websites are opened through Home; the website-tab state does not expose a new-tab plus action. Ctrl+T and Ctrl+N are blocked in embedded website contents.
- The compact External AI toolbar places Home at the left, then an active-account dropdown with a green check on the selected account, followed by that account's horizontal website tabs. Add account and account-management actions remain fixed at the right. Switching accounts swaps the tab strip to that account without mixing tab or session state.
- Tabs can be dragged to reorder and the tab context menu supports Close tab, Close other tabs, Close tabs to the right, and Close all tabs.

## Migration from the earlier profile model

The former release stored one provider-specific profile per partition. Migration converts each legacy profile into a separate External AI account using the same immutable profile ID. This is intentionally a one-to-one migration: old sessions are never silently merged, because merging could combine distinct signed-in identities. The partition name therefore remains unchanged and existing login data remains in place. Legacy renderer tab metadata is associated with its corresponding migrated account on first launch.

## Per-account storage management

AI Assistant → Settings → External AI account storage lists every account. Clearing one account requires confirmation, closes only that account's active WebContents, clears its session storage and HTTP cache, flushes the session, and preserves the account name and tab definitions. The Electron `clearStorageData()` call is made against only the selected account's `Session`; other accounts are not touched. Deleting an account performs the same scoped cleanup and then removes its metadata.

## Resize and loading lifecycle

The native browser surface reserves an inline-start gutter so it cannot cover the renderer-owned AI panel resize boundary. The resize interaction uses pointer capture and handles pointer cancellation. Loading is tracked per WebContents tab; the native surface is hidden during navigation so a theme-aware MARGYN-branded loading surface can be shown, then restored when the document finishes loading. This is a document lifecycle indicator, not a guarantee that every provider's client-side application has fully hydrated or is usable.

## Security and runtime

- Remote navigation requires HTTPS and rejects localhost, private-network addresses, file URLs, and credential-bearing URLs.
- Each embedded view has Node integration disabled, context isolation and sandbox enabled, and web security enabled. No app preload is attached to remote pages.
- Navigation is restricted to the selected AI website and its configured identity-provider domains.
- OAuth/identity popups are permitted only for allow-listed destinations and are assigned the originating account's partition, without an app preload or privileged bridge. Popup redirects are checked too.
- Site permission requests are denied except Chromium's sanitized clipboard-write permission from a known AI/authentication origin. Camera, microphone, location, notifications, and device APIs are not granted.
- Background views are hidden and background-throttled. The Electron main process owns the WebContentsViews and account-to-session mapping; the renderer receives a narrow preload API.
- On tab close and application exit, Chromium storage and cookies are flushed with a bounded shutdown fallback.

## Provider limitations

A remote provider controls its own authentication policies. Some providers block embedded Chromium/Electron sessions or require a system-browser flow. MARGYN does not bypass CSP, frame restrictions, bot protection, certificate checks, or provider security rules. Navigation errors are classified where possible and the recovery UI offers retry or opening the official website externally. An external system-browser session does not share the embedded account's cookies. Compatibility must be verified against each live provider; loading its initial document alone does not establish that authentication or all website features work.
