# Frontend Spec

The web app is a three-pane "Journal" workbench: a quiet, paper-white, print-like surface in
which the gap signal is the most salient element. Authority for the full design is
`docs/superpowers/specs/2026-10-07-ui-revamp-design.md`.

## Design language ("Journal")

- Palette (CSS variables mapped into `tailwind.config`; no colors outside the token file):
  paper `#FFFFFF`, hairline `#D9D9D6`, row selection `#F1F1EF`; ink `#111111` / `#3A3A3A` /
  `#86868A`; evidence ramp by count 1 `#EEF3EE`, 2-4 `#C5D9C8`, 5+ `#5F8F69` (white text);
  gap amber `#B45309` (hatch + 1.5px outline); AI-content surface `#FFFBEB`. The only action
  color is solid black buttons. No shadows; radius 2px on controls, 0 on matrix cells.
- Type: IBM Plex Serif 600 (wordmark, run title, panel headings), IBM Plex Sans (13px body,
  12px dense lists), IBM Plex Mono (counts, design codes, PMIDs, NCT ids); `tabular-nums`
  globally. Self-hosted via `@fontsource`.
- Signature: **gap-first matrix**. Evidence cells recede in a green ramp with the count always
  printed; empty cells carry amber diagonal hatch and the word "gap". Never invert this.
- **Three cell states, not two** (ADR-009). Between full evidence and full gap sits *partial
  coverage*: studies exist, but only for some populations (adult-only, pediatric-only, US-only,
  ex-US-only). Rendered as the evidence cell plus a dashed outline and corner badges naming what
  is covered (`ADULT` / `PEDS` / `US` / `EX-US` / indication counts such as `4/11 IND`, in Plex
  Mono micro-caps; three facets is the readability ceiling). The badge text, not the outline,
  carries the meaning. A cell with no studies stays fully hatched regardless of coverage.
- Corner badges (each with a tooltip and a legend entry): synthesis gap, trial in progress,
  grey literature only.
- Primary / synthesis split: a vertical rule separates the taxonomy's
  `gap_rules.primary_evidence_columns` from the non-suppressing columns. Read from the loaded
  taxonomy, never hardcoded.
- **`synthesis` taxonomy flag:** a design may carry `synthesis: true` in the taxonomy (v1: SLR
  only; ECON is a model, not a synthesis). The synthesis-gap badge appears on a primary-evidence
  cell with `count > 0` when its row has no study in any synthesis-flagged column. Validation
  rejects `synthesis: true` on a primary-evidence column.
- AI-generated content uses the pale amber surface with the eyebrow "CANDIDATE GAP ·
  AI-GENERATED · VERIFY BEFORE CITING", plus model id and run date; never styled like
  deterministic counts.
- Motion: 120ms fades and panel slides only; none under `prefers-reduced-motion`. Dark mode is
  out of scope.
- The agent pipeline tracker (Retrieve -> Screen -> Classify -> Synthesize) with live-pulse
  state is a product feature, not chrome: it makes the multistep reasoning legible.

## Layout

Full-viewport shell with no page scroll; each pane scrolls independently.

- **Left rail (~240px):** wordmark, **+ New run**, run library, pipeline tracker, and
  `RunProgress` while a run is in flight.
- **Center (flex):** run header, `RunStatus` banner when failed or partial, tabs, legend under
  the matrix, disclosure line pinned to the bottom. Tabs are Matrix / Gaps / Provenance for all
  runs; Review (n) and Research agenda appear only on live runs (agenda only for live runs).
  "+ New run" swaps the center for the input form; submitting returns to the Matrix tab.
- **Right detail panel (~420px):** selected-cell detail (header with state tag, coverage facets,
  studies grouped by source tier, search scope for gap/partial cells); empty state when nothing
  is selected.
- **Breakpoints:** below 1280px the detail panel becomes a dialog sheet opened on selection (Esc
  closes it and returns focus to the cell); below 900px the rail collapses behind a "Menu"
  button. Mobile is usable, not tuned.
- **URL state** (`useSelection`, no router): `?run=<id>&cell=<OUTCOME>.<DESIGN>&tab=<matrix|gaps|provenance|review|agenda>`.
  Loading a URL restores run, cell and tab; unknown cell/tab codes are ignored. Cell and tab
  changes use `replaceState`; switching runs uses `pushState` and clears `cell`. The demo has no
  `run` param.
- **Keyboard (W3C APG grid):** `role="grid"` with roving tabindex; arrows move focus,
  Home/End go to row ends, Ctrl+Home/End to grid corners. Focus alone does not select; Enter or
  click selects. Esc clears selection (or closes the sheet). `[` / `]` select the previous /
  next gap cell in row-major order.

## Views

1. **Run view:** the three-pane workbench above: matrix, detail panel, provenance panel (queries
   issued + hit counts, screening exclusions with reasons), gap cards, `needs_review` tray.
2. **Map library** (M3): saved runs, re-run with current taxonomy, diff vs previous run.
3. **Share view** (M3): read-only link, no auth to view; export PNG (matrix), CSV (studies), and
   a formatted "background paragraph + citation list" copy block.

## States & accessibility

Legend must name all three states explicitly — an unlabeled third state reads as a rendering bug. Loading = step tracker (no bare spinners). Empty = instructional invitation (M0 copy is good). Error = names the actual failure and the recovery action — never blame "timeouts" generically (M0 lesson). Keyboard: cells focusable with visible focus ring (done), drawer is `aria-expanded` region, color never sole meaning-carrier (hatch + label carry gap state; badge text carries partial coverage, and partial cells must be distinguishable from full-evidence cells in greyscale and for color-vision deficiency — verify this, three states is where that guarantee usually breaks). Respect `prefers-reduced-motion` (done).

## Stack note

Vite + React + Tailwind, componentized: `AppShell`, `Matrix`, `Legend`, `DetailPanel`,
`PipelineTracker`, `RunLibrary`, `GapCards`, `ProvenancePanel`, `NeedsReviewTray`,
`ResearchAgendaPanel`, `RunStatus`, `InputRail`; Radix primitives where accessibility is hard.
