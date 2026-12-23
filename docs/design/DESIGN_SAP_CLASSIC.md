# Classic theme (SAP Enterprise)

Read `DESIGN-CONTEXT.md` first. Classic (`data-theme-style="classic"`) is a restrained, opaque enterprise data interface built for high-density scanning with crisp `1px` borders, `0px` square geometry, and zero decorative blur or shadow clutter on data surfaces.

## Context and goals

Give mill planners and analysts an unambiguous, precision-grid instrument inspired by SAP CorBu / Horizon enterprise patterns without simulating legacy chrome or sacrificing modern WCAG 2.2 AA contrast.

## Design tokens and foundations

- **Continuous ramp & contrast snap**: Smoothly blends opaque stepped surfaces along `--theme-d` (`0..100`), snapping text and `--on-primary` roles at `DARK_THRESHOLD = 41` so mid-slider states never collapse contrast.
- **Surfaces (light → dark)**:
  - `--bg`: `#e5ecf4` (94% mixed with `--ah`) → `#0f1620` (93% mixed with `--ah`)
  - `--s0`: `#ffffff` → `#1b2635` (primary cards & panels)
  - `--s1`: `#f5f8fc` → `#151f2d` (zebra / secondary bands)
  - `--s2`: `#ebf1f7` → `#101824` (table headers, key column)
  - `--s3`: `#dfe8f2` → `#223044` (dark table header, body buttons)
  - `--s4`: `#d1deec` → `#2a3b52` (hover wells)
- **Borders**: `--bdr` (`#b8c9dc` → `#2d425a`), `--bdrHi` (`#7f9bb8` → `#4d6b8c`). Static cards must use `box-shadow: none` and `backdrop-filter: none`.
- **Text**: Light (`--text: #112438`, `--text-hi: #081523`, `--dim: #314b66`, `--mute: #455f7a`); Dark (`--text: #edf3f9`, `--text-hi: #ffffff`, `--dim: #b2c5d8`, `--mute: #8fa6bf`).
- **Dynamic accent**: `--primary` shifts to `0.68 × --al` on light (`--on-primary: #ffffff`) and `1.12 × --al` on dark (`--on-primary: #071625`). `--primary-bg` and `--md-sys-color-primary-container` tint hover/selection states consistently across any hue.
- **Semantic roles**: `--success` (`#0b6e35` / `#34d399`), `--warning` (`#8a5100` / `#fbbf24`), `--danger` (`#a31621` / `#f87171`).
- **Geometry**: All radii (`--component-radius`, `--radius-xs..pill`) must remain `0px`, except the shared Rake Predictor action pill container.
- **Typography**: `--font-body` / `--font-display` (`IBM Plex Sans`), `--font-data` (`IBM Plex Mono` with `tabular-nums slashed-zero`).

## Component-level rules

- **Headers & navigation**: Floating headers use the shared `--overlay-fill` / `--overlay-blur` contract with `1px solid var(--bdrHi)` and crisp `2px` active indicators; reduced transparency switches seamlessly to solid `--overlay-solid`. Active header actions use `--primary` + `--on-primary`.
- **Cards & KPI tiles**: Solid `--s0` surface, `1px solid var(--bdr)`, square corners, zero shadow, zero hover lift or tilt on static cards. KPI tiles carry a `3px` structural top accent rule (`var(--kc, var(--primary))`) and neutral `IBM Plex Mono` figures unless semantic intent (`intent-warning`, `intent-profit`) applies.
- **Buttons**: Flat solid fills (`--s1` light / `--s3` dark) with `1px solid var(--bdrHi)`. Required states: default, hover (border + text shift to `--primary`), focus-visible (`2px solid var(--primary)` outline), active/selected (`--primary` fill + `--on-primary` ink), disabled (`opacity: 0.55`, grayscale).
- **Inputs & selects**: Solid `--input-bg` with `1px solid var(--bdrHi)` boundaries. Focus replaces the legacy yellow wash with `--input-hover`, `--primary` border, and a crisp `2px solid var(--primary)` outline.
- **Tables (ALV data grid)**: Sticky header band (`--s2` light / `--s3` dark) with `2px` bottom rule (`--bdrHi` / `--primary`), zebra striping (`--s0` / `--s1`), `1px` structural gridlines, tinted key first column (`--s2`), accent-wash hover, and accent-harmonized selected rows (`--md-sys-color-primary-container` + `inset 3px 0 0 var(--primary)`).
- **Menus & overlays**: Shared `--overlay-solid` (`#eef4fb` light / `#162334` dark), `--overlay-radius: 2px`, `--overlay-blur`, and opaque reduced-transparency fallback. Never hardcode dark-only dropdown backgrounds (fixed on `PM-Yard.html`).
- **Status markers & alerts**: Square corners, `1px` semantic border, restrained tinted background, explicit text labels.
- **Rake Predictor exception**: `.rake-siding-actions` keeps its shared single-pill container; segments remain borderless with `1px` dividers. `Order details` stays a flat integrated footer with one top separator.
- **Responsive & overflow**: Preserve horizontal scroll wrappers on dense grids and wrapping/centered action rails on screens `<= 768px`.

## Accessibility requirements and testable acceptance criteria

- Body, dim, and mute text must achieve `>= 4.5:1` contrast against `--s0`, `--s1`, and `--bg` at both `d=0` (light) and `d=100` (dark).
- Primary buttons and active tabs must achieve `>= 4.5:1` contrast between `--on-primary` and `--primary` on both light and dark modes (no hardcoded `#ffffff` on bright dark-mode accents).
- Keyboard focus must show a `2px solid var(--primary)` outline with visible offset on every interactive control (`Highlight` under `forced-colors: active`).
- Reduced transparency (`data-reduce-transparency="1"`) and `prefers-reduced-motion: reduce` must eliminate blur and entrance/transition motion cleanly.

## Content and tone standards

Use concise, sentence-case operational copy (`Plan`, `Map`, `Export`, `Order details`) and uppercase tracked column/eyebrow labels only where structural hierarchy benefits. Avoid decorative emojis or ambiguous single-icon controls without accessible names and tooltips.

## Anti-patterns and prohibited implementations

- Do **not** layer frosted gradients, drop shadows, or blur inside static data cards, panels, or table cells.
- Do **not** hardcode `#ffffff` text over `--primary` or fixed amber/gold focus/selection fills that clash with dynamic `--ah` accents.
- Do **not** hardcode dark-mode hex colors inside per-page dropdown overrides (`PM-Yard.html`, etc.).
- Do **not** round corners on inputs, cards, badges, or table cells in Classic (outside the documented Rake action pill exception).
- Do **not** lift or tilt passive enterprise cards on hover.

## QA checklist

- [ ] Light (`d=0`), dark (`d=100`), and midpoint (`d=41`) render with readable `--text`, `--dim`, `--mute`, and `--on-primary`.
- [ ] Custom accent hues (e.g., green, amber, magenta) tint borders, active tabs, and selected table rows harmoniously.
- [ ] `PM-Yard.html` dropdown menus render light in light mode and dark in dark mode.
- [ ] Zero rounded corners on cards, buttons, inputs, badges, and tables (Rake pill exception only).
- [ ] Keyboard Tab / Escape / focus-visible outlines are clearly visible everywhere.
- [ ] `data-reduce-transparency="1"` produces opaque, blur-free menus and headers.
- [ ] Desktop (`1440px`), tablet (`768px`), and mobile (`320px`, `390px`) layouts stay free of clipping or horizontal overflow.
