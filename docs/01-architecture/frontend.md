# Frontend Spec

Carry the M0 design system forward — it's validated with the design partner.

## Design language (from M0)

- Palette: porcelain `#F6F8F6` bg, ink `#16262E`, teal `#0E7C7B` (evidence), amber `#B96D00` on `#FFF7EA` (gaps), line `#DCE4E0`.
- Type: IBM Plex Serif (display), IBM Plex Sans (body), IBM Plex Mono (data/labels).
- Signature: **gap-first matrix** — filled cells recede in teal alpha scaled by count; empty cells carry amber diagonal hatch + "GAP". Never invert this.
- **Three cell states, not two** (ADR-009). Between full evidence and full gap sits *partial
  coverage*: studies exist, but only for some populations (adult-only, pediatric-only, US-only,
  ex-US-only). Rendered as the teal evidence cell plus corner badges naming what is covered —
  population, geography and indication (`ADULT` / `PEDS` / `US` / `EX-US` / indication counts such
  as `4/11 IND`, in Plex Mono micro-caps; three facets is the readability ceiling) and a partial amber
  edge — visually closer to evidence than to gap, so gap primacy survives the addition. The
  badge text, not the edge color, is what carries the meaning; the edge is reinforcement.
  A cell with no studies stays fully hatched regardless of coverage.
- Agent pipeline tracker (Retrieve → Screen → Classify → Synthesize) with live-pulse state is a product feature, not chrome: it makes the multistep reasoning legible in demos. Wire it to real server step events in M1.

## Views

**Demo ordering (C2):** matrix first, then **"here are the exact searches I ran"**, then the
proposed research questions. Provenance outranks the gap narratives — for this audience the
searches are what make the gaps believable, so the provenance panel is a demo-critical surface,
not an inspector's detail tucked behind a disclosure triangle. Order the run view accordingly.

1. **Run view** (exists in M0): input rail, matrix, cell drawer, provenance panel, gap cards. M1 additions: provenance panel (queries issued + hit counts, screening exclusions with reasons), `needs_review` tray, grey-literature visual treatment (dashed cell ring), trial-in-progress badge.
2. **Map library** (M3): saved runs, re-run with current taxonomy, diff vs previous run ("2 new studies since March").
3. **Share view** (M3): read-only link, no auth to view; export PNG (matrix), CSV (studies), and a formatted "background paragraph + citation list" copy block for proposal writing.

## States & accessibility

Legend must name all three states explicitly — an unlabeled third state reads as a rendering bug. Loading = step tracker (no bare spinners). Empty = instructional invitation (M0 copy is good). Error = names the actual failure and the recovery action — never blame "timeouts" generically (M0 lesson). Keyboard: cells focusable with visible focus ring (done), drawer is `aria-expanded` region, color never sole meaning-carrier (hatch + label carry gap state; badge text carries partial coverage, and partial cells must be distinguishable from full-evidence cells in greyscale and for color-vision deficiency — verify this, three states is where that guarantee usually breaks). Respect `prefers-reduced-motion` (done).

## Stack note

M0 is a single-file React artifact with inline styles. M1 migrates to Vite + React + Tailwind, componentized: `<Matrix>`, `<Cell>`, `<Drawer>`, `<PipelineTracker>`, `<GapCards>`, `<ProvenancePanel>`. Visual parity with M0 is an explicit acceptance criterion — the artifact is the design reference.
