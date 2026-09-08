# Collaboration — Rosalie

## What this is

A project built because it's worth building, intended to be put out in the open. Not a venture,
not a credential play. Rosalie is the domain half of it: the taxonomy, the labeled evaluation
set, and the judgment about what a gap means to a practitioner are hers, and none of it can be
engineered around. Chad builds it.

If anything ever comes of it publicly — a write-up, a poster, a talk — **she's first author.**
Settled, not negotiated, and nobody needs to think about it again.

## Question routing

Anything clinical, pharmacological, or study-design related goes to Rosalie — never to the
builder's judgment as a stand-in. Taxonomy wording, inclusion criteria, what counts as evidence,
what a gap means in practice. Architecture, ranking, and scope are the builder's. Every domain
answer recorded in `00-product/open-questions.md` came from her.

## What she supplies

| | Feeds | Timing |
|---|---|---|
| Taxonomy review — outcome rows and design columns, v1 sign-off | `01-architecture/data-model.md` | done (ADR-007) |
| Gold set: 2 drug–indication cases, hand-labeled per `02-evaluation/gold-set-spec.md` | M2 eval harness | 29 September 2026 |
| Error review — looking at what the tool missed and why | prompt and taxonomy iteration | 2–3 rounds during M2 |

## Ground rules

- Her labeling effort is bounded — under 10 hours total, at her pace, alongside rotations. If
  the scope grows past that, the scope shrinks; her hours don't grow.
- No gap claim ships as validated before her gold set says so.
- She has no licensed database access (C1), so proposed study designs assume free public data
  only (ADR-015). This is now the tool's default for everyone.

## Risks

- **Availability.** Rotations and recruiting can slip the gold set, which slips M2. Mitigation:
  the builder pre-labels one case as a strawman she corrects — correcting runs about 3x faster
  than labeling from scratch.
- **Scope creep from good ideas.** She'll have them — comparators, new disease areas. They go to
  the backlog under `later/`. Credibility sequence first.
