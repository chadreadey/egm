# UI revamp: three-pane workbench, Journal style

**Date:** 2026-10-07 · **Status:** approved in brainstorming, pending spec review · **Scope:** `apps/web`, plus one taxonomy flag in `@egm/shared`

## Problem

The run view is one `max-w-5xl` column: input, library, tracker, legend, matrix, then the
"cell drawer", which is a plain section rendered below the matrix. Clicking a cell changes
content that may be off-screen, so the user often does not see it. Provenance, gap cards, and
research agenda stack further down. The visual language (porcelain / teal / amber, M0 parity)
is inherited from the prototype artifact and is no longer wanted.

## Decisions

| Decision | Choice | Rejected |
|---|---|---|
| Scope | Re-layout + restyle; data model and API unchanged | Restyle only; full product-flow rethink |
| Layout | Three panes: navigator · matrix · detail | Matrix + right panel only; full-width matrix + popover |
| Style | "Journal": white paper, black ink, Plex Serif headings, square corners | Clinical light (Inter/blue); dark workbench |
| Build | Radix primitives where a11y is hard + own Tailwind tokens | shadcn/ui (needs Tailwind v4 migration); Mantine |
| Behaviour adds | Keyboard grid + URL state; primary/synthesis column split + corner badges; search-scope block on gaps | Verify-before-copy gate (deferred); per-row payer tag (redundant) |

Research basis (2026-10-07): master-detail side panel is the standard pattern for a
detail-on-click matrix of this size; EPPI-Mapper / 3ie maps separate primary studies from
reviews; FDA CDS guidance (rev. 2026-01) and the automation-bias literature (Goddard 2012) call
for every output to expose its basis, and for "not found by our search" to be distinguishable
from "confirmed absent"; W3C APG grid pattern for keyboard navigation.

## 1. Layout

Full-viewport shell, no page scroll; each pane scrolls independently, so the matrix never
leaves view.

- **Left rail (~240px):** wordmark · **+ New run** button · run library (current run
  highlighted) · pipeline tracker, plus `RunProgress` while a run is in flight.
- **Center (flex):** run header (subjects, study count, sources, taxonomy version, model,
  date; the "Illustrative data" note when showing the demo) · `RunStatus` banner when failed
  or partial · tabs **Matrix · Gaps · Provenance · Review (n) · Research agenda** (agenda tab
  only for live runs) · legend under the matrix · disclosure line pinned to the bottom of the
  pane.
- **Right detail panel (~420px):** selected cell detail (§4); empty state "Select a cell.
  Arrow keys work." when nothing is selected.
- **New run:** "+ New run" swaps the center pane for the `InputRail` form (drug, context,
  provider, analyst note). Submit returns the center to the Matrix tab; progress shows in the
  rail. First load shows the demo fixture, as today.
- **Below ~1280px:** the detail panel becomes an overlay sheet (Radix Dialog) opened on
  selection; Esc closes it and returns focus to the cell. **Below ~900px:** the left rail
  collapses behind a menu button. Mobile is usable, not tuned.

### Component map

| Today | After |
|---|---|
| `App.tsx` (layout + state) | `AppShell` (layout) + `useSelection` (cell/tab/run URL state) |
| `CellDrawer` | `DetailPanel` (+ `SearchScope`, `StudyList` subcomponents) |
| `LegibilityToggle` | removed; Journal type scale is the legible default |
| `Matrix`, `Legend`, `PipelineTracker`, `RunProgress`, `RunLibrary`, `ProvenancePanel`, `GapCards`, `NeedsReviewTray`, `ResearchAgendaPanel`, `RunStatus`, `InputRail` | restyled and relocated; `Matrix` gains grid-keyboard and selection-highlight props, others keep their props |

## 2. Visual system ("Journal")

Tokens live as CSS variables mapped into `tailwind.config` and replace the porcelain / teal /
amber set. Colors are not invented outside the token file.

- **Surfaces:** paper `#FFFFFF`; hairline `#D9D9D6`; no shadows. Radius 2px on controls, 0 on
  matrix cells. Row selection = light grey `#F1F1EF`; selected cell = 2px ink outline.
- **Ink:** `#111111` primary, `#3A3A3A` secondary, `#86868A` muted. The only action color is
  solid black buttons (no blue).
- **Type:** IBM Plex Serif 600 for wordmark, run title, panel headings; Plex Sans 13px body,
  12px dense lists; Plex Mono for counts, design codes, PMIDs, NCT ids. `tabular-nums`
  globally. Self-hosted via `@fontsource/ibm-plex-serif|sans|mono` (no runtime Google
  dependency).
- **Evidence ramp:** three steps by count: 1 → `#EEF3EE`, 2–4 → `#C5D9C8`, 5+ → `#5F8F69`
  with white text. The count is always printed in the cell.
- **Gap:** amber `#B45309` diagonal hatch on paper, 1.5px amber outline, the word **gap**.
  Remains the most salient element (ADR-001).
- **Partial coverage:** evidence fill + dashed outline + badge glyph; must be distinguishable
  from evidence and gap in greyscale and under CVD simulation (EGM-29 criterion carried over).
- **Corner badges:** small mono glyphs top-right of a cell, each with a tooltip (Radix) and a
  legend entry. Synthesis gap, trial in progress (`trial_in_progress`), grey-lit only
  (`grey_only`). No separate payer-gap marker: the claims column's gap cells already show
  which rows lack claims evidence (a per-row tag was tried in the prototype and was redundant
  noise).
- **Primary / synthesis split:** a vertical rule separates the taxonomy's
  `gap_rules.primary_evidence_columns` from the non-suppressing columns (v1: RCT/COH/CLM/XS |
  SLR/ECON). Read from the loaded taxonomy and never hardcoded.
- **Synthesis gap badge:** shown on a primary-evidence cell with `count > 0` when that row has
  no study in any column the taxonomy flags `"synthesis": true` (v1: SLR only; ECON is a model,
  not a synthesis). Derived client-side from the `Matrix`; this is the display half of EGM-33's
  "synthesis gap" state, using the same definition.

### Taxonomy change (the one change outside `apps/web`)

`taxonomy/taxonomy_v1.json` gains `"synthesis": true` on the SLR design. `@egm/shared`'s
taxonomy type gains optional `synthesis?: boolean` on a design, and validation rejects
`synthesis: true` on a primary-evidence column. The web fixture copy of the taxonomy is updated
to match. No other `@egm/shared` changes.
- **AI content:** pale amber surface `#FFFBEB`, eyebrow "CANDIDATE GAP · AI-GENERATED · VERIFY
  BEFORE CITING", plus model id and run date. Never styled like deterministic counts.
- **Motion:** 120ms fades and panel slides only; none under `prefers-reduced-motion`.
- **Dark mode:** out of scope. Tokens are variables so a theme can be added later.

## 3. Matrix interaction and URL state

**Keyboard (W3C APG grid):** `role="grid"` with row and column header cells; roving tabindex
(one cell tabbable; Tab enters and leaves the grid). Arrows move focus; Home/End go to the row
ends; Ctrl+Home/End go to the grid corners. Focus alone does not select. **Enter or click**
selects and populates the detail panel. **Esc** clears selection (or closes the sheet) and
returns focus to the cell. **`[` / `]`** select the previous / next gap cell in row-major
order. Empty non-gap cells are focusable and say "No studies classified here."

**Selection highlight:** selected cell gets the ink outline; its row and column headers go bold
with grey fill. Other cells are not dimmed, which would weaken the gap signal.

**URL state (`useSelection`, no router dependency):**
`?run=<id>&cell=<OUTCOME>.<DESIGN>&tab=<matrix|gaps|provenance|review|agenda>`.
- Loading a URL reopens the run, selects the cell, and opens the tab.
- An unknown cell or tab code is ignored without error.
- Cell and tab changes use `replaceState`; switching runs uses `pushState`, and Back returns to
  the previous run.
- Switching runs clears `cell`. The demo has no `run` param.

**Gap cards → matrix:** *not in this revamp.* `GapNarrative` (`q`, `why`, `d`, `gap_type`)
carries no outcome/design reference, so a card cannot be linked to a cell reliably. Adding one
requires a synthesis-schema and prompt change. That is filed as a follow-on rather than done by
parsing prose.

## 4. Detail panel

Top to bottom:

1. **Header:** "Outcome × Design" (taxonomy labels, serif); state tag (GAP / PARTIAL /
   EVIDENCE / NOT SCOREABLE); count and design code in mono.
2. **Coverage facets:** existing adult / pediatric / US / ex-US chips (logic unchanged).
3. **Studies in this cell**, grouped by `source_tier`: *Published* (`indexed`), *Registered*
   (`trials_registry`), *Grey literature* (`grey`). Each row shows title, year, PMID or NCT id
   (linked to PubMed / CT.gov, or `url`), population and geography tags, and an inline marker
   when `needs_review` (with `review_reason`). Expanding a row shows the screening `reason` and
   `rule` and the classification `confidence`. There is no classifier rationale; none is
   stored.
4. **Search scope** (gap and partial cells only): the run's `queries` (source, query string,
   hit count), labeled *run-wide*, not per-cell; "N needs-review studies were tentatively
   classified here" (studies with `needs_review` whose classification lands in this cell); the
   run's quarantined-batch count; and the line "Absence here means none of these searches
   returned a classifiable study, not that none exists."
5. **Nearby evidence** (gap cells): counts and links for the same row's other primary-evidence
   cells.
6. Existing "what could I study" placeholder card. Still no model call from the panel.

## Testing

- Existing component tests kept and re-pointed where markup moved; `LegibilityToggle` tests
  removed with the component.
- New unit/component tests:
  - grid keyboard model (arrows, Home/End, Enter, Esc, `[`/`]`, roving tabindex);
  - `useSelection` URL round-trip, including unknown cell/tab and run switching
    (push vs replace);
  - synthesis-gap derivation (row with and without a review; reads the `synthesis` flag from
    the taxonomy, so a renamed review column still works);
  - taxonomy validation rejects `synthesis: true` on a primary-evidence column;
  - `DetailPanel` grouping by `source_tier`, search-scope shown only for gap and partial cells,
    needs-review count scoped to the cell;
  - narrow-screen sheet closes on Esc and restores focus.
- Manual verification in the browser preview at 1440 / 1100 / 800px with screenshots, plus a
  greyscale check of evidence / partial / gap.
- `pnpm typecheck` and `pnpm test` green at the root.

## Docs

`docs/01-architecture/frontend.md`: remove the "visual parity with M0" criterion and the
"Demo ordering (C2)" section; replace the palette with §2 tokens and describe the three-pane
layout. Accessibility rules there are kept unchanged.

## Out of scope

Dark mode; verify-before-copy gate on gap cards; gap card → cell linking (needs schema change);
per-cell query targeting (needs pipeline change); new API endpoints; `@egm/shared` changes
beyond the taxonomy `synthesis` flag; M3 features (share links, exports, auth).
