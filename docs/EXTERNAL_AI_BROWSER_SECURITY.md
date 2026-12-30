# External AI Browser — security and account isolation

## Account-owned browser sessions

Remote AI pages do not belong to MARGYN's internal API Provider settings. Each user-created External AI account maps to one stable Electron persistent partition, `persist:margyn-external-ai-<immutable-account-id>`. All provider/website tabs opened within that account use the same `Session`. Different account IDs map to different sessions. Display names can be changed without moving or resetting the partition.

The account metadata store contains names, stable IDs, tab definitions, ordering, and active selections. It never contains serialized cookies, passwords, OAuth tokens, or provider credentials. Chromium owns and persists website data within the corresponding partition.

## Migration

Legacy provider-specific profiles are migrated one-to-one into External AI accounts using the old immutable IDs. No sessions are merged. This retains the existing partition names and prevents a legacy account's cookies from being assigned to another identity. Legacy tab metadata is mapped to the matching migrated account when the renderer first starts.

## External content boundary

Remote AI pages run without the trusted app preload, Node integration, or a path to the app IPC bridge. The embedded view retains `contextIsolation`, Chromium sandboxing and `webSecurity`; DevTools are disabled for remote views.

Top-level navigation is restricted to HTTPS origins under the selected AI website's approved domain roots and known identity-provider roots. Local/private IP ranges, `localhost`, non-HTTPS schemes, credential-bearing URLs and arbitrary public HTTPS sites are rejected. Popup windows are allowed only for approved AI/authentication destinations and explicitly use the originating account's persistent partition. Popup pages receive no app preload and have navigation and redirect guards.

Remote sessions deny camera, microphone, location, notifications, USB/HID/serial, filesystem and other privileged permissions. Only Chromium's sanitized clipboard-write permission is considered, and only from an approved AI or authentication origin. Clipboard read is not granted by this permission.

Every app IPC request is validated against the trusted local renderer sender/frame. The remote AI WebContentsView has no preload and cannot invoke application IPC. Authentication data remains in the account's persistent Chromium session; it is not copied to the app renderer or the MARGYN AI provider-key vault.

## Scoped storage clearing

The account-storage action first closes active WebContents owned by the selected account, then clears storage data and HTTP cache on that account's `Session`, and flushes the resulting session state. It preserves account metadata and tab definitions so the user can sign in again. Other account sessions are not resolved or cleared by this operation.

## Limitations and user responsibility

This is a defence-in-depth configuration, not a guarantee of zero security risk. A compromised AI provider, browser-engine vulnerability, malicious content served by an approved provider, operating-system compromise, or credential phishing can still affect a user. Provider sign-in policy can forbid embedded webviews or require a system browser; MARGYN does not bypass those restrictions. If a provider changes its official sign-in domains, its verified domains must be reviewed and added to the navigation allow-list before that sign-in flow can continue.

Camera/microphone and other privileged site permissions are intentionally blocked. Voice input or other features requiring those permissions may not work inside the embedded browser. The user remains responsible for provider account security, MFA, password hygiene, service terms and data-sharing choices.
