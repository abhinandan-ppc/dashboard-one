# Neomorph theme (Soft UI)

Read `DESIGN-CONTEXT.md` first. Neomorph (`data-theme-style="neomorph"`) uses restrained directional depth on a single sculpted canvas to distinguish controls and surfaces while keeping operational data calm and easy to scan.

## Context and goals

Provide a tactile, low-noise soft-UI aesthetic built around a single light-porcelain or dark-slate material where consistent lighting (top-left highlight, bottom-right shadow) replaces hard borders and cursor glow.

## Design tokens and foundations

- **Canvas (`--neo-bg`)**: Blends porcelain light (`#e5ebf1` 94% mixed with `--ah`) to sculptural slate dark (`#20252d` 93% mixed with `--ah`) continuously across `--theme-d` (`0..100`).
- **Directional lighting pair** (must remain consistent across all elements):
  - Light: `--neo-shadow-light: rgba(255, 255, 255, 0.90)`, `--neo-shadow-dark: rgba(138, 154, 174, 0.44)`
  - Dark: `--neo-shadow-light: rgba(255, 255, 255, 0.085)`, `--neo-shadow-dark: rgba(0, 0, 0, 0.62)`
- **Inner specular bevel**: `--neo-bevel-light` / `--neo-bevel-dark` sharpen extruded card edges subtly without introducing borders.
- **Raised vs recessed material fills**:
  - `--neo-surface-raised`: subtle `145deg` convex sheen for cards and buttons.
  - `--neo-surface-sunk`: subtle `145deg` concave well for inputs, tracks, and pressed controls.
- **Text & `--on-primary` snaps** (snapped at `DARK_THRESHOLD = 41`):
  - Light: `--text: #1c2836`, `--text-hi: #0f1823`, `--dim: #3d5064`, `--mute: #4a5c6f`, `--on-primary: #ffffff`
  - Dark: `--text: #edf2f7`, `--text-hi: #ffffff`, `--dim: #a8b9cb`, `--mute: #8fa2b8`, `--on-primary: #071625`
- **Dynamic accent**: `--primary` shifts to `0.70 × --al` on light and `1.12 × --al` on dark so filled primary actions clear WCAG AA in both modes.
- **Typography**: `--font-body` / `--font-display` (`IBM Plex Sans`), `--font-data` (`JetBrains Mono` with `tabular-nums` reserved for technical figures, not every label).
- **Radius scale**: `--component-radius: 22px`, `--radius-xs: 10px`, `--radius-sm: 14px`, `--radius-md: 18px`, `--radius-lg: 24px`, `--radius-xl: 28px`, `--radius-pill: 999px` (header `24px`, cards/panels/overlays `22px`, sub-panels/KPI tiles `18px`, inputs `14px`, pill buttons/tab tracks `999px`, preset grid `18px` outer with `5px` padding and `13px` concentric buttons).

## Component-level rules

- **Cards & panels**: One shallow extruded surface (`--neo-surface-raised`, `--shadow-md`, `border: none`). Passive containers (`.card`, `.panel`, `.glass-card`, `.data-table-wrap`) must stay stationary when clicked inside — never collapse passive panels into an inset shadow on `:active`.
- **Buttons**: Default raised (`--neo-surface-raised`, `--shadow-sm` + specular bevel). Hover deepens the opposing shadow pair and tints ink to `--primary`. Active/pressed/selected depresses into a recessed well (`--neo-surface-sunk`, `--shadow-inset`). Primary actions use solid `--primary` + `--on-primary` (never hardcoded `#ffffff`).
- **Inputs & wells**: Concave recessed wells (`--neo-surface-sunk`, `--shadow-inset`) with `--mute` placeholders and visible `2px solid var(--primary)` keyboard focus ring alongside the soft inset shadow.
- **Tab tracks & segmented controls**: Recessed concave outer track (`--neo-surface-sunk`, `--shadow-inset`) holding flat inactive tabs and a raised active item — avoids nested shadow soup.
- **Tables**: One outer raised data well, subtle tonal header band, flat rows with hairline shadow dividers, quiet hover tint, and left-bar `--primary` selected row indicator.
- **Status markers & alerts**: Quiet canvas fill, explicit text, small semantic indicators. Information-only markers must not look like raised clickable buttons.
- **Menus & overlays**: Shared `--overlay-solid: var(--neo-bg)`, `--overlay-fill`, `--overlay-blur`, `--overlay-radius: 22px`, and `--overlay-shadow` with opposed shadows plus subtle specular bevel. Never hardcode dark-only menu hex colors (`PM-Yard.html` fixed).
- **Rake Predictor**: One outer pill shadow on `.rake-siding-actions` with flat segments; `Order details` has no independent elevation or rounded pill inside its parent card.
- **Responsive**: Preserve wrapping centered action groups and touch targets (`>= 44px`) on mobile widths `<= 768px`.

## Accessibility requirements and testable acceptance criteria

- All text roles (`--text`, `--dim`, `--mute`) must hold `>= 4.5:1` contrast independently of shadow contrast on `--neo-bg` in light, dark, and midpoint (`d=41`) states.
- Primary filled buttons must pair `--primary` with snapped `--on-primary` (`>= 4.5:1`).
- Keyboard focus must always render a visible `2px solid var(--primary)` outline (`Highlight` in `forced-colors: active`).
- Cursor-follow glow (`.glow-edge`, `.glow-sheen`, `.glow-ripple`) must stay disabled (`display: none`).
- Reduced transparency (`data-reduce-transparency="1"`) and `prefers-reduced-motion: reduce` must remove blur and animations cleanly.

## Content and tone standards

Use concise sentence-case labels (`Plan`, `Map`, `Export`, `Order details`). Reserve monospace strictly for IDs, counts, and numeric figures so soft surfaces remain scannable and calm.

## Anti-patterns and prohibited implementations

- Do **not** collapse passive cards/panels inward when a user clicks inside them (`:active` inset belongs on interactive controls only).
- Do **not** nest raised drop shadows on every child inside a raised card or table wrapper.
- Do **not** mix competing light directions or add radial omnidirectional neon bloom halos.
- Do **not** hardcode `#ffffff` text on dark-mode primary buttons or hardcoded `#20262f` fills on dropdowns.
- Do **not** re-enable cursor-follow perimeter glow inside Neomorph.

## QA checklist

- [ ] Light mode shows clean porcelain highlights (top-left) and soft cool shadows (bottom-right) without grey mud.
- [ ] Dark mode shows legible sculptural slate separation (no flat dead-black voids).
- [ ] Clicking inside cards/panels does not invert their shadow state; buttons/tabs press cleanly.
- [ ] `PM-Yard.html` dropdowns adapt properly between light and dark modes and custom hues.
- [ ] Primary buttons show high-contrast ink in both light and dark modes.
- [ ] Tab focus outlines are unmistakably visible around inputs, buttons, and tabs.
- [ ] Tables render as one raised well with flat rows and clean horizontal separators.
