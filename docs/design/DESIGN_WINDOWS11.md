# Windows 11 theme (Fluent 2 / WinUI 3)

Read `DESIGN-CONTEXT.md` first. Windows 11 (`data-theme-style="win11"`) mirrors native WinUI 3 / Fluent 2 design language: Mica canvas, layered acrylic flyouts, `4px` `ControlCornerRadius` controls, `8px` `OverlayCornerRadius` cards/dialogs, directional elevation bevel strokes, `2px` bottom-accent `TextBox` focus bars, `3px` `SelectorBar` active tab indicators, and `Segoe UI Variable` typography.

## Context and goals

Provide an unmistakably native Windows 11 desktop feel clearly distinct from Modern Glass (soft translucent glass), Classic (`0px` opaque enterprise grid), and Neomorph (`22px`/`999px` dual-shadow Soft UI) while preserving 100% of dashboard layout, density, accessibility, and dynamic slider controls.

## Design tokens and foundations

- **Mica base canvas** (subtly tinted by `--ah`, blended continuously across `--theme-d 0..100`):
  - Light (`d=0`): `#f3f3f3` (95% mixed with `--ah`)
  - Dark (`d=100`): `#202020` (96% mixed with `--ah`)
- **Layer & card fills**:
  - `--win-layer`: `rgba(255,255,255,0.52)` light / `rgba(58,58,58,0.30)` dark
  - `--win-card`: `rgba(255,255,255,0.72)` light / `rgba(255,255,255,0.052)` dark
  - `--win-card-solid`: `#fbfbfb` light / `#2b2b2b` dark
  - `--win-ctrl-fill`: `rgba(255,255,255,0.70)` light / `rgba(255,255,255,0.0605)` dark
  - `--win-flyout-solid`: `#fcfcfc` light / `#2c2c2c` dark
- **Acrylic glass & Bloom tokens**:
  - `--win-acrylic-blur`: `blur(44px) saturate(190%) brightness(1.06)` (floating flyouts, menus, dialogs, headers, and `PM-Yard.html` side/nav chrome)
  - `--win-acrylic-card-blur`: `blur(28px) saturate(165%) brightness(1.04)` (cards, panels, KPI tiles, table wraps, alerts, flow nodes, and inherited `--glass-blur` surfaces across all 16 pages)
  - `--win-acrylic-ctrl-blur`: `blur(18px) saturate(155%) brightness(1.03)` (buttons, inputs, selects, tabs, badges, chips, pills, and table headers)
  - `--win-acrylic-noise`: monochrome etched-glass `feTurbulence` SVG grain (`baseFrequency='0.88'`, `numOctaves='3'`, `opacity='0.115'` dark / `0.075` light, tiled `160px × 160px`)
  - `--win-acrylic-sheen`: subtle top-edge frosted luminosity gradient paired with noise across overlays, headers, cards, and KPIs
  - Flat Mica background canvas (`background-image: none`, no radial Bloom gradient behind Mica)
- **Directional elevation strokes**:
  - `--win-card-stroke`, `--win-divider`, `--win-ctrl-stroke`, `--win-ctrl-bevel` (bottom-weighted in light mode, top-edge lit in dark mode), `--win-input-bottom` (`ControlStrongStrokeColorDefault`).
- **Typography**:
  - `--font-body`: `'Segoe UI Variable Text', 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif`
  - `--font-display`: `'Segoe UI Variable Display', 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif`
  - `--font-data`: `'Cascadia Code', 'Cascadia Mono', 'JetBrains Mono', Consolas, monospace`
- **Corner geometry**: `--radius-xs: 2px`, `--radius-sm: 4px`, `--radius-md: 4px`, `--radius-lg: 8px`, `--radius-xl: 8px`, `--component-radius: 8px`, `--overlay-radius: 8px`.
- **Dynamic accent & status roles**: Default hue `199` yields Win11 Accent Blue (`--primary` light `0.68× --al` with `#ffffff` ink; dark `66–76%` with `#000000` ink). System status tokens follow Fluent semantic hues (`#0f7b0f`/`#6ccb5f`, `#9d5d00`/`#fce100`, `#c42b1c`/`#ff99a4`).
- **Motion**: Fast decelerate curve `--win-ease: cubic-bezier(0, 0, 0, 1)` (`167ms` reveal, `83ms` control feedback, zero bounce).

## Component-level rules

- **Window header & navigation**: `8px` corners, hairline `--win-divider` border, shared `--overlay-fill` / Acrylic `--win-acrylic-blur` (`64%` dark / `68%` light; `86%` light over `PM-Yard.html`'s dark 3D canvas) + `--win-acrylic-noise`, and `4px` beveled control buttons.
- **Cards & KPI tiles**: `8px` corners, `--win-card` fill, `--win-acrylic-card-blur`, subtle `--win-acrylic-noise` grain, `1px` `--win-card-stroke` (top edge slightly lit in dark mode), minimal `--shadow-xs`. Semantic warning/profit KPIs use a `3px` left accent border.
- **Tabs / SelectorBar**: Flat underline strip (`border-bottom: 1px solid var(--win-divider)`); active segment displays a `3px` bottom `--primary` accent bar and subtle hover plate.
- **Buttons**: `4px` corners, `--win-ctrl-fill`, directional bevel border (`border-bottom-color` in light, `border-top-color` in dark), solid `--primary` + `--on-primary` for primary actions.
- **Inputs (`TextBox` / `ComboBox`)**: `4px` corners, `1px` `--win-input-bottom` stroke that thickens to a `2px solid var(--primary)` bottom accent bar on `:focus` (`2px` outline on `:focus-visible`).
- **Tables (`ListView` / `DataGrid`)**: `8px` outer card frame, horizontal hairline dividers, subtle hover plate, selected rows highlighted with `inset 3px 0 0 var(--primary)`.
- **Badges, alerts & progress**: `4px` `InfoBadge` / `InfoBar` boxes and `4px`-tall capsule `ProgressBar`.
- **Acrylic flyouts & dialogs**: Shared `--overlay-solid: var(--win-flyout-solid)`, `--overlay-tint: 64%` dark / `68%` light, `--overlay-radius: 8px`, `--overlay-blur: blur(44px) saturate(190%) brightness(1.06)`, `--win-acrylic-noise`, and completely opaque/blur-free fallback under `data-reduce-transparency="1"` and `@media (prefers-reduced-transparency: reduce)`.

## Accessibility requirements and testable acceptance criteria

- All text tokens (`--text`, `--dim`, `--mute`) must maintain `>= 4.5:1` contrast on `--s0` / `--win-card` in light (`d=0`) and dark (`d=100`).
- Primary buttons must maintain `>= 4.5:1` between `--on-primary` and `--primary` in both light and dark modes.
- Keyboard focus must remain visible (`2px solid var(--primary)` outline).
- `prefers-reduced-motion: reduce` and `data-reduce-transparency="1"` must disable motion and blur cleanly.

## Content and tone standards

Use concise sentence-case labels (`Plan`, `Map`, `Export`, `Order details`) and standard Windows 11 clarity (quiet headings, minimal all-caps).

## Anti-patterns and prohibited implementations

- Do **not** use pill (`999px`) buttons, cards, or tabs in Windows 11 (controls use `4px`, cards/overlays use `8px`).
- Do **not** add bouncy spring curves or cursor-follow neon glow.
- Do **not** replace `TextBox` bottom-accent focus styling with full-box glowing washes.
- Do **not** hardcode `#ffffff` ink on bright dark-mode accents.

## QA checklist

- [ ] Light (`d=0`) renders `#f3f3f3` Mica with crisp `#fbfbfb`/white cards, directional bottom bevels, and `4px`/`8px` geometry.
- [ ] Dark (`d=100`) renders `#202020` Mica with `#2b2b2b` layered cards, lit top bevels, and `#60cdff`-style accent blue with black ink.
- [ ] Inputs show the `2px` bottom accent bar on focus.
- [ ] Tabs show the `3px` bottom accent bar on active items.
- [ ] Clicking **Windows 11** persists cleanly across reload and with stale older tabs open (`jspl-hub-theme-style-v2`).
- [ ] Zero leftover `material3` references remain in the codebase.
