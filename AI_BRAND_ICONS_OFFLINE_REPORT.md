# MARGYN — Offline External AI Brand Icons

## Scope

The External AI catalogue now has a local SVG asset for every one of its 38 services in both light and dark modes. Assets live in `public/ai-icons`, which is included in the source ZIP and is copied into the Next.js static export as part of the normal build.

## Resolution order

`BrandIcon` follows this order for each brand:

1. `<brand>-color.svg`
2. `<brand>.svg`
3. `<brand>-brand-color.svg`
4. `<brand>-brand.svg`
5. `fallback-<brand>-<light|dark>.svg`

The first four names are the matching static files from the existing `@lobehub/icons-static-svg` dependency. `scripts/copy-ai-icons.js` copies that package into `public/ai-icons` during `postinstall`. The last entry is the self-contained local fallback shipped in this ZIP. No runtime CDN request is made.

The component observes the app's `html[data-mode]` attribute and switches between the local light and dark fallback SVGs immediately when the user changes theme. The fallbacks include their own contrast-safe tile, so they do not rely on CSS backgrounds, remote styles, or system colour-scheme preferences.

## Assets included

- 92 SVG fallback files: 46 brand/provider slugs × 2 theme variants.
- `brands.json`: brand labels, local fallback names, and accent values used by the fallback artwork.
- `README.md`: asset resolution and attribution notes.
- External AI renderer and Electron catalogs use the same brand slugs for all 38 services.

## Brand-source and accuracy note

Where the installed Lobe Icons static catalogue has a matching provider asset, that catalogue SVG is preferred over the local fallback. Lobe Icons documents its static SVG package as a 340+ AI/provider brand collection and is MIT-licensed. Where no matching upstream asset is present, MARGYN uses the bundled compact vector fallback. Those fallback drawings are locally redrawn brand cues, not a claim that every path is the trademark owner's exact official master artwork. Brand names and marks remain the property of their respective owners.

## Verification

- Focused External AI and brand-icon tests: **58 passed**.
- Full plain-JavaScript suite: **369 passed / 372 total**. Three existing failures remain in the legacy AI-tab layout assertion and orange-accent contrast assertions; these are outside the icon changes.
- All 92 SVG files parsed as XML successfully.
- Automated test confirms that all 38 External AI catalogue entries have both light and dark local SVGs, renderer/Electron mappings match, and `BrandIcon` prefers local package SVGs before fallbacks.
- Production Next/Electron build and in-window visual QA were not run because installed npm dependencies are not present in this environment.

Meta AI uses its own `metaai` icon slug, independent of Meta model-provider marks, so the brand can resolve to the upstream `metaai-color.svg` asset where present.
