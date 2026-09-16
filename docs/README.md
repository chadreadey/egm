# Evidence Gap Mapper — Build Documentation

**Status:** M0 prototype shipped (Claude artifact, validated by design partner). This package is the source of truth for taking it from prototype to product.

## What this is

Evidence Gap Mapper (EGM) takes a drug–indication pair, retrieves and classifies the published evidence into an outcome-domain × study-design matrix, and surfaces the *empty cells* — the unstudied intersections that constitute a publishable research agenda. Primary user: student and early-career HEOR/managed-care researchers. Design partner: Rosalie (PharmD candidate, AMCP chapter VP, active biosimilar-switch researcher) — she supplies domain taxonomy, gold-standard eval labels, and the demo audience.

## How to use this package

Every document is written so a ticket or PR can be lifted from it with minimal rewriting:

- `00-product/` — why this exists, who it's for, and the design-partnership terms. Read first.
- `01-architecture/` — system design: retrieval layer, agent pipeline, data model, frontend spec.
- `02-evaluation/` — the eval framework and the gold-set spec Rosalie will fill. **This is the critical path.**
- `03-engineering/` — stack, API contracts, reliability, security. PR reviewers check against these.
- `04-roadmap/` — milestones M0→M4 and a ticket-ready backlog (EGM-1 …) with acceptance criteria.
- `05-process/` — ticket template, PR template, and the decision log (ADRs) seeded with choices already made.
- `06-interviews/` — design-partner interview transcripts and their summaries.

These docs live in the repository, beside the code they describe. A second standalone copy existed at
`~/Downloads/egm-docs` and drifted apart from this one: it went stale on the engineering docs while
collecting all of the product work, and four different decisions ended up sharing the numbers ADR-017
through ADR-020. The trees were merged here on 16 September 2026 and the product-side decisions
renumbered to ADR-021 through ADR-024, so the code's existing citations (ADR-017 for the provider
selector, ADR-018 for concurrency) remain correct. This tree is now the only source of truth. Do not
fork it again.

## Lifecycle at a glance

```
M0 Prototype ──► M1 Reliable Core ──► M2 Eval Harness ──► M3 Shareable App ──► M4 MCP Server
  (DONE)          real retrieval,      gold set + scoring,   saved maps, share    same pipeline as
  artifact,       schema validation,   prompt iteration      links, exports       tools inside
  2-call agent    standalone app       loop w/ Rosalie                            Claude / Cowork
```

The gating rule: **M3 does not ship until M2 recall targets are met.** A gap map that misses published studies produces confident false gaps, which is worse than no tool.

## Ground rules established during M0

1. Gap-first visualization: absence is the highlighted signal (amber hatch), evidence recedes (teal).
2. Structured output from an LLM is a breakable contract — validation and salvage parsing are first-class layers (learned the hard way; see ADR-003 and `03-engineering/reliability.md`).
3. Taxonomy is versioned data owned by the domain partner, never hardcoded engineering opinion.
4. Every gap claim ships with a "candidate — verify before citing" frame until eval says otherwise.
