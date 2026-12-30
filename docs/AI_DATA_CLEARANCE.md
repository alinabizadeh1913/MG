# MARGYN AI Data & Memory Clearance

MARGYN v8.4.0 exposes separate controls for local AI data and provider-side resources. These controls are intentionally explicit: a local deletion never claims to delete data held by a model provider, and a provider-side deletion is offered only for documented endpoints supported by the selected provider integration.

## Local MARGYN data

- **Saved AI memory** removes records from `ai_memory` in both the saved and temporary AI databases.
- **Conversation context & history** removes local chat messages and clears rolling summaries and serialized context from conversation records. Chat records and their titles remain. New requests therefore stop receiving the deleted local conversation history.
- **Generated AI Library** removes generated Lesson and Quiz results, quiz questions, quiz attempts, and follow-up conversations owned by those results. Ordinary chat conversations and standalone AI memory remain.
- **MARGYN document file library** removes cached PDF/document copies stored in MARGYN's private `userData/library` folder and clears local Recent Files, drawings, notes and study-session records. Original files in user-selected Windows folders are not touched.
- **Active PDF resume cache** removes the separate private `active_document.pdf` copy used to restore the active document after app restart. It does not delete the source file in the user's Windows folders. The document may remain visible in the current in-memory reader until it is closed or the app restarts.
- **Custom prompt templates** removes user-created Lesson and Quiz prompt templates from saved and temporary scopes. Built-in prompt definitions, provider settings and API credentials remain untouched.
- **Local usage analytics** removes MARGYN's local per-day/provider/model request and token counters. It does not change any provider-side usage, quota, billing or rate-limit state.

All database operations run through the MARGYN database layer and are flushed to local persistence. Managed document copies and the optional active-PDF resume cache are deleted only from the application's private user-data folders. The managed-library cleaner skips directories and non-regular entries, and reports files that could not be removed. Each action has its own topmost global typed-confirmation dialog.

## Provider-side resources currently supported

Remote resources are scoped to the provider account/workspace represented by the API key. MARGYN scans only credentials assigned to the currently selected model, deduplicating identical keys. The selected model is a routing hint; provider resources are not necessarily model-specific.

| Provider | Separate cleanup category | Official API operation | Scope / caution |
|---|---|---|---|
| OpenAI | Cloud files | `GET /v1/files`, `DELETE /v1/files/{file_id}` | Deleting a file also removes it from vector stores that reference it. It does not delete a fine-tuned model or erase provider logs. |
| OpenAI | Vector stores | `GET /v1/vector_stores`, `DELETE /v1/vector_stores/{vector_store_id}` | Removes the vector-store resource. Standalone file objects are a separate category. |
| Google Gemini | Uploaded Files | `GET /v1beta/files`, `DELETE /v1beta/files/{file}` | Deletes File API resources owned by the requesting project. Gemini File resources also have provider-defined expiration behavior. |
| Google Gemini | Explicit cached contents | `GET /v1beta/cachedContents`, `DELETE /v1beta/cachedContents/{id}` | Deletes explicitly created `CachedContent` resources only. It does not clear implicit prompt caching or conversation history outside this API. |
| Anthropic Claude | Files | `GET /v1/files`, `DELETE /v1/files/{file_id}` | Deletes Files API resources in the key's workspace. It does not erase Messages API retention logs or training/retention policy records. |
| Groq | Batch files | `GET /openai/v1/files`, `DELETE /openai/v1/files/{file_id}` | Limited to Files API resources such as Batch input/output files; it is not a general model-memory or inference-history deletion API. |

Other providers, including gateways that only proxy inference, do not show a cloud-delete action unless MARGYN has a documented and integrated delete API for that resource.

## Safety model

1. Provider API keys remain in the Electron main process and encrypted key vault; they are never returned to the renderer.
2. Requests use fixed official API hosts. The renderer cannot supply a URL or arbitrary resource identifier path.
3. Scans are read-only and do not generate model output or consume model tokens.
4. A cloud delete requires an exact typed phrase and a successful, complete scan of the selected category across all assigned keys.
5. The main process performs a fresh scan immediately before deletion. If inventory has changed or the scan is incomplete, deletion is refused.
6. Partial provider failures are reported per category and per key. A failure in one category does not unnecessarily block a separately verified category.
7. Provider API errors are sanitized; API keys and raw provider error bodies are never sent to the renderer.

## What this does not clear

- Provider-side inference logs, abuse monitoring records, billing counters, usage history, rate limits, monthly quotas, or context-window capacity. Clearing MARGYN's local usage analytics only clears local counters.
- Provider training-data settings, organization retention policies, legal holds, or account-level data controls.
- Generic “model memory” that is not represented by a documented, manageable API resource.
- Files exported with Windows **Save As** to user-selected folders, or original PDFs managed outside the AI Library.

For data-retention requests beyond the API resources above, use the provider's account console or official privacy/data-request process. MARGYN never reports those records as deleted unless the provider exposes a verifiable API operation for them.
