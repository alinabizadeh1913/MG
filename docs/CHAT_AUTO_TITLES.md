# Semantic Chat Auto-Titles

MARGYN names a new conversation after its first successful assistant response.

## Design

- The first assistant completion receives a short private instruction to infer a concise title from the user's intent and the answer it is producing.
- The model returns the title as a final `[[MARGYN_TITLE: ...]]` metadata line in that same completion.
- The renderer filters the metadata trailer while streaming, so it never appears in the transcript.
- Before persistence, the trailer is removed from the assistant body and the validated title is saved to the conversation row.
- If a provider omits or produces an invalid trailer, MARGYN uses a local, zero-request fallback based on the first user request.
- Manually renamed conversations are not overwritten by an in-flight automatic title update.

## Cost and privacy

This does not make a second model/API call. Title metadata is generated as a small suffix of the first response, adding only a small amount of output. No external title service, additional credential, or additional conversation data transfer is introduced.

## Limits

The model may occasionally ignore the metadata instruction. The deterministic local fallback keeps the conversation usable in that case. Existing manually named conversations are preserved; automatic naming applies to new conversations that still have the `New conversation` placeholder.
