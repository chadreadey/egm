# Milestones

## M0 — Prototype ✅ (shipped)

Claude artifact: 2-call agent (web retrieval → classify; synthesize), gap-first matrix, pipeline tracker, cell drawer, gap cards, salvage parser (M0.1 patch). Validated by design partner. **Role going forward: design reference + demo stopgap.** No further investment beyond critical demo fixes.

## M1 — Reliable Core (target: ~3 weekends of build time)

> **Build status (2026-09-08):** implemented and unit-tested, not yet reviewed or run against
> live services. 243 tests green across `shared` (51), `pipeline` (115), `eval` (47), `web`
> (13), `api` (17). Implemented: EGM-1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 28, 29,
> 30, 31, 32 and the eval CLI; EGM-2 checked visually against the prototype. **Not yet done:**
> a live end-to-end run with real keys (the p50 < 90s criterion is unmeasured); the taxonomy
> applicability subject is hardcoded to biologics for every run (modality lookup is a follow-on
> ticket); no commit yet.

Standalone app, server-side pipeline, real retrieval. **Exit criteria:** PubMed + CTG retrieval with logged queries and synonym expansion; 4-step pipeline with schema validation, salvage, quarantine; provenance panel in UI; SQLite persistence; visual parity with M0; ustekinumab demo runs end-to-end under 90s p50 without babysitting. *Blocked by: nothing. Start now.*

## M2 — Eval Harness (calendar-gated by Rosalie's gold set)

**Exit criteria:** `egm eval` CLI scoring all five metric families with diff reports; >= 2 gold cases ingested; >= 2 error-review rounds completed; targets met or consciously re-ratified (recall >= 0.90 retrieval, **gap precision >= 0.95** per ADR-011); results.jsonl trend demonstrably improving; disclosure line wired into UI. *Blocked by: gold set delivery — **committed date 29 September 2026**. Mitigation running: builder strawman-labels case 2.* Engineering of the harness itself is NOT blocked — build it against the strawman case immediately.

## M3 — Shareable App

> Note: there is no chapter demo (D3). Exit criteria below are unchanged; the success signal is
> updated. The project is intended to be released openly.

**Exit criteria:** map library + re-run diff; share links (read-only, revocable); exports (matrix PNG, studies CSV, proposal-background copy block); staleness banner; grey-lit and trial-in-progress cell badges; feedback affordance live; hosted with a real domain. **Gate: M2 targets met** (gap precision >= 0.95, ADR-011). Success signal: the tool used unprompted for a second, unplanned question.

## M4 — MCP Server (the "plugs in nicely" release)

**Exit criteria:** `map_evidence` / `get_map` / `list_maps` tools over the same service layer; works in Claude/Cowork; README quickstart for a stranger; parity test (MCP-generated map identical to web-generated). Stretch: taxonomy-editing tool for Rosalie.

## Explicitly deferred (backlog, not roadmap)

Multi-domain expansion beyond pharma/HEOR · comparator-vs-comparator matrices · PRISMA-style flow export · team workspaces · Rosalie's future feature ideas (parked with love in backlog under `later/`).
