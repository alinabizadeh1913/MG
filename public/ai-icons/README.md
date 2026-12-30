# Offline AI brand SVGs

This directory is shipped with MARGYN and is served locally from `/ai-icons/`; the UI does not fetch logos from a CDN.

`fallback-<brand>-light.svg` and `fallback-<brand>-dark.svg` are bundled local vector fallbacks for every External AI catalog brand. The resolver prefers the matching `@lobehub/icons-static-svg` artwork (`*-color.svg`, `.svg`, `*-brand-color.svg`, `*-brand.svg`) when it exists, then uses the bundled fallback. The Lobe Icons static package is MIT licensed and is copied here by `scripts/copy-ai-icons.js` during `postinstall`. This means official upstream marks are made local before the app build; the packaged app does not request a CDN.

Some Lobe Icons assets are first-party brand/provider marks; the local fallback artwork is a compact redrawn brand cue where a matching upstream icon is unavailable. Brand and product names/logos are trademarks of their respective owners.

`metaai` is kept as a separate alias from `meta` so Meta AI can resolve its own provider artwork without affecting Meta model-family icons.
