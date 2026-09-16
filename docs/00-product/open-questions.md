# Open Questions for Rosalie

Everything here is a decision only the domain partner can make. Each item lists what it
blocks and the default the builder will assume if no answer arrives — so nothing stalls
on her calendar.

This document deliberately avoids the project's internal shorthand. Where the codebase uses
a short code, the plain-language name is used here instead; the mapping is below for
reference only.

## Shorthand used inside the project (you never need to use these)

**Outcome domains — the rows of the matrix**

| Code | What it means |
|---|---|
| EFF | Clinical effectiveness |
| PER | Persistence and adherence |
| SWB | Switch-back to the originator / discontinuation after switching |
| SAF | Safety and immunogenicity |
| HCRU | Healthcare resource utilization (visits, hospitalizations, infusions) |
| COST | Costs |
| PRO | Patient-reported outcomes and quality of life |

**Study designs — the columns of the matrix**

| Code | What it means |
|---|---|
| RCT | Randomized controlled trial |
| COH | Cohort study using electronic health records or a registry |
| CLM | Claims / administrative database study |
| XS | Cross-sectional study or survey |
| SLR | Systematic literature review or meta-analysis |
| ECON | Economic model (for example a cost-effectiveness or budget-impact model) |

**Other project shorthand**

- **Milestone 1 (Reliable Core)** — the real application with reproducible PubMed and
  ClinicalTrials.gov searches. Building now.
- **Milestone 2 (Evaluation Harness)** — measuring how often the tool is right, against her
  hand-labeled answer key. Blocked on that answer key.
- **Milestone 3 (Shareable App)** — saved maps, share links, exports; the version she would
  demo to her American Managed Care Pharmacy chapter.
- **Gold set / gold case** — her hand-labeled answer key: the studies she knows belong on the
  map for a given drug–indication pair, plus the cells she is confident are truly empty. The
  tool's output is scored against it.
- **EGM-17, EGM-9, etc.** — internal ticket numbers, listed only so answers can be traced to
  the work they unblock.

---

## Section A. Taxonomy — ANSWERED, ratified as taxonomy v1 (see ADR-007, ADR-008)

| | Question | Answer |
|---|---|---|
| A1 | Switch-back its own row, or merged into persistence? | **Own row.** |
| A2 | Immunogenicity split out of safety? | **Yes — its own row.** Grid is now 8 rows. |
| A3 | Qualitative / mixed-methods column? | **Out of scope for v1.** Parked for v2. |
| A4 | Economic models kept distinct from observed evidence? | **Keep separate**, and a models-only row is a **gap** — specifically a *payer gap* (ADR-010). |
| A5 | Does a systematic review make an outcome "studied"? | **No — never suppresses a gap flag.** |
| A6 | Does the grid need a population distinction? | **Yes — pediatric vs adult, and US vs non-US.** Mechanism decided by builder: per-cell coverage badges (ADR-009). |

Recorded in `01-architecture/data-model.md`; the JSON file is authored at scaffold time (EGM-1).

### Section A residuals — both resolved

**A4-b · ANSWERED.** A cost row holding only economic models and no claims analysis is a gap,
and specifically a **payer gap**. This generalized: the primary-evidence column set is RCT,
COH, CLM, XS; SLR and ECON never suppress a gap flag. An outcome row with an empty claims cell
is a payer gap however much trial evidence sits beside it, because for a managed-care reader
claims evidence is the decision-relevant evidence. A payer gap renders as a gap — the naming
lives in the gap narratives, per ADR-010.

**A6-b · Mechanism (builder call, ADR-009): per-cell coverage badges.** The matrix stays one
8x6 object; each filled cell carries badges for what its studies actually cover, and partially
covered cells render as a third state between evidence and gap. Rejected: run-level scoping
(hides "adult-only" from the single view she asked for) and faceted matrices (splitting a thin
literature four ways makes it look almost entirely empty). Confirmed with her: she is
comfortable defending a three-state matrix.

## Sections B, C, D — ANSWERED

| | Question | Answer |
|---|---|---|
| B1 | Which drug for gold case 2? | Adalimumab or infliximab, **across all indications**, not IBD alone. A run covers all indications (ADR-013). |
| B2 | A sparse third case? | **Skip.** Over-claiming stays unmeasured — disclosure required (ADR-011). |
| B3 | Bar for "the tool must find this"? | **Preceptor rule** accepted as drafted. |
| B4 | Accuracy targets? | **Gap-claim precision 95%** (ADR-011). |
| B5 | Search window and language? | All years, English only, year shown on every study. |
| B6 | Which conference proceedings? | **Broadened** — managed care plus disease-area congresses; the list widens with the indication set. |
| B7 | Delivery date? | **29 September 2026.** |
| C1 | Claims or EHR access? | **None** — she has no licensed database access. Proposed study designs must not require one. |
| C2 | Demo ordering? | Matrix → **exact searches** → proposed questions. Provenance outranks the narratives. |
| C3 | PRISMA framing? | **Definitively not.** "Verify before citing" is load-bearing product copy. |
| C4 | Screening edge calls? | As drafted — safety-relevant case reports included and flagged; abstract and paper linked, counted once. |
| D3 | Chapter demo date? | **None.** Built to be built, and released openly. |

## Still open

**Data access · verify, don't assume.** Columbia's platform carries MarketScan and IQVIA IMRD
(`03-engineering/data-resources.md`), but only the public catalog was checked — no query has
been run, and the data use agreement's terms for this use are unread. Confirm before any of it
reaches a study proposal.

*(Conference deadlines and poster logistics: dropped. There is always another meeting; the build is the point. Authorship is settled — see `partnership.md`.)*

## Question routing

All clinical, drug, and study-design questions go to the design partner — never to the
builder's judgment as a stand-in. Every domain answer in this document came from her. The
builder decides architecture, ranking, and scope.

## Section E. R&D chain — OPEN, for the next interviews (not only Rosalie)

Source: `00-product/rd-chain-verification-findings.md` and the 14 September 2026 review. Decided
items from that review are ADR-021 (investor persona dropped; monitoring core after MVP) and
ADR-022 (three gap-cell states).

| | Question | Why it matters | Ask |
|---|---|---|---|
| E1 | Who is the post-market (S8) user: medical affairs and lifecycle teams inside a sponsor, or investigators looking for unanswered questions? | Decides the buyer and the vocabulary ("evidence gap" inside pharma means a stakeholder-need gap in an evidence plan), and whether indication expansion is a loop back to discovery or a parallel branch. | More interviews; medical affairs or lifecycle-management contacts when found. |
| E2 | Does preclinical target selection (S3) use the literature at all, or run on epidemiology and clinical intuition? | Decides whether biotech target diligence is a real extension of the matrix. | a small-biotech contact. |
| E3 | At which stage does a formal HEOR function first engage on an asset? | One audit says Phase 2 on a small survey of large pharma; the other says not established. Decides whether HEOR and HTA-strategy teams at S6–S7 are reachable for the comparator-network use, and where the MVP should sit. | Columbia faculty via the MPH contact; Rosalie's HEOR contact. |
