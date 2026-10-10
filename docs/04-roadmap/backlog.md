# Ticket-Ready Backlog

Status legend: ✅ implemented + unit-tested (2026-09-08 build; unreviewed) · ⬜ not started.

Conventions: `EGM-n` ids stable forever; sized S (<0.5 day) / M (0.5–1.5 days) / L (multi-day, consider splitting). AC = acceptance criteria. Copy a block into the tracker, add assignee, go.

## M1 — Reliable Core

**EGM-1 · ✅ Monorepo scaffold · S**
Vite+React+TS web app, Fastify API, shared package, CI (typecheck, lint, test). AC: `pnpm dev` runs both; a shared type imports on both sides; CI green on main.

**EGM-2 · ✅ (visual parity checked; API-wired view in progress) Port M0 UI into componentized app · M**
`<Matrix> <Cell> <Drawer> <PipelineTracker> <GapCards>` from the artifact reference. AC: side-by-side visual parity with M0 screenshots; keyboard focus + reduced-motion preserved; taxonomy rendered from `taxonomy_v1.json` not constants (8 rows — immunogenicity is its own row per ADR-007).

**EGM-3 · ✅ Run API + job lifecycle · M**
`POST /runs`, `GET /runs/:id`, SSE step events, SQLite persistence of MapRun. AC: tracker in UI driven by real server events; run re-renderable offline from stored MapRun (provenance contract test passes).

**EGM-4 · ✅ PubMed retrieval (E-utilities) · M**
esearch/efetch client, API key, rate limiting, 7-day query cache, query strings logged to run. AC: ustekinumab demo returns >= 20 candidates; identical repeat run hits cache; queries visible in provenance panel. *Addendum (2026-09-22):* the AC was satisfiable by a single unsorted page of 20, which is what shipped; the 214-hit demo query fetched 20. Fixed by EGM-37.

**EGM-5 · ✅ ClinicalTrials.gov v2 retrieval · S**
Studies endpoint client; NCT records normalized with `source_tier: "trials_registry"`. AC: in-progress ustekinumab trials appear as candidates; dedup vs PubMed by NCT id works. *Addendum (2026-09-22):* one page of 20, unordered, and `hit_count` fell back to the page length because `countTotal` was never requested — the panel showed 20 for a 290-trial query. Fixed by EGM-37.

**EGM-6 · ✅ Dedup & normalization · M**
PMID/DOI/NCT/fuzzy-title dedup; `supersedes` linking for abstract→paper. AC: fixture set with 6 known dupes collapses correctly; abstract+paper counts once in matrix.

**EGM-7 · ✅ Synonym expansion (RxNorm + Purple Book) · M**
Brand/generic/biosimilar-suffix expansion feeding query generation. AC: query set for "ustekinumab biosimilar" includes Stelara, Wezlana, ustekinumab-auub; gold-set synonym-only studies retrieved (verify in M2). Company development codes (ABP 654) are not expanded — ADR-025.

**EGM-8 · ✅ Screening step · M**
Batched include/exclude with reasons; asymmetric uncertainty prompt; schema-validated; quarantine path. AC: every excluded candidate shows a reason in provenance; deliberately truncated fixture exercises salvage → partial run, not failure.

**EGM-9 · ✅ Classification step · M**
Loads `taxonomy/taxonomy_v1.json` (8 rows, 6 columns, `applies_to`, `primary_evidence`).
Batched design+outcomes classification; taxonomy definitions injected from file; enum validation against loaded taxonomy; confidence + needs_review. AC: editing a taxonomy definition changes model behavior with no code change; invalid enum → re-ask → quarantine path tested.

**EGM-10 · ✅ Synthesis step + gap cards wiring · S**
Port M0 synthesis to server; exactly-3 schema. AC: gap cards render from server output; prompt hash in provenance.

**EGM-11 · ✅ Provenance panel UI · M**
Queries, hit counts, exclusions+reasons, quarantine tray, run metadata. AC: "why is this cell empty" answerable entirely from panel; needs_review count visible when nonzero.

**EGM-28 · ✅ Population & geography classification + cell coverage state · M**
Classification emits `population` and `geography` per study (ADR-009); matrix function derives
per-cell `coverage`; `partial_coverage` flag exposed to the frontend. AC: a cell whose studies
are all adult flags partial, not filled; `unclear` values never silently coerce to a covered
population; prompt explicitly forbids inferring population from author affiliation, and a
fixture of a US-authored ex-US registry study classifies as non-US.

**EGM-29 · ✅ Three-state cell rendering + legend · M**
Partial-coverage cell treatment per `01-architecture/frontend.md`, legend naming all three
states. AC: partial cells distinguishable from full-evidence cells in greyscale and under
color-vision-deficiency simulation; badge text carries the meaning, not color alone; gap cells
remain the loudest element on screen (ADR-001 not weakened).

**EGM-30 · ✅ Gap detection over primary-evidence columns + payer gaps · M**
Taxonomy marks `primary_evidence` per column (RCT/COH/CLM/XS primary; SLR/ECON non-suppressing);
row-level `payer_gap` when the claims cell is empty (ADR-007, ADR-010). AC: a row containing only
a systematic review still flags its primary-evidence cells as gaps; a cost row with three
economic models and no claims analysis flags as a gap; a row rich in RCT evidence with an empty
claims cell is labeled a payer gap; synthesis output names payer gaps in those words.

**EGM-31 · ✅ Mine research-agenda statements from reviews · M**
Extract "future research" / "limitations" prose from SLR and scoping-review records already
retrieved; store as `research_agenda[]` on the MapRun with source study id and verbatim quote
(ADR-016). AC: quotes are stored verbatim and always attributed to a resolvable identifier —
never paraphrased; rendered under a heading that reads as *another author's claim*, visually and
verbally distinct from a derived gap; excluded from gap-precision scoring; a review with no such
section yields nothing rather than an invented quote.

**EGM-32 · ✅ Plural subject in the data model · S**
`MapRun.input` carries `subjects[]` rather than `drug` (ADR-016). AC: schema, storage and API
accept a list; M1 UI populates exactly one and renders unchanged; a two-subject fixture
round-trips through storage without loss, with no cross-drug UI shipped.

**EGM-12 · ✅ Reliability hardening pass · S**
Error-class taxonomy in logs+UI, timeouts/backoff/circuit breaker per reliability.md. AC: kill NCBI mid-run in a test → circuit opens, UI names upstream failure plainly, run marked failed-with-cause.

## M2 — Eval Harness

**EGM-13 · ✅ GoldCase ingestion · M**
`goldcase-template.xlsx` → GoldCase JSON, validated against `02-evaluation/gold-set-schema.md`.
AC: all seven rejection rules fire with the offending row named, never coerced or silently
dropped; the two stress-test rules (>=3 synonym-only, >=2 grey) warn rather than reject and the
warning reaches the eval report; `unknown` gap cells are excluded from the scoring denominator;
strawman case round-trips; taxonomy version pinning enforced.

**EGM-14 · ✅ Scoring CLI · L**
`egm eval run --case X`: retrieval recall, screening F1 + over-exclusion, classification accuracy/F1 + confusion matrix, gap precision, results.jsonl append. AC: metrics match hand-computed values on a tiny synthetic case; run pins pipeline/prompt/taxonomy/model versions.

**EGM-15 · ✅ Miss diff report · M**
Per-eval markdown report: each missed/wrong study + the stage it was lost. AC: report for strawman case is directly usable in a Rosalie error-review session (dogfood one).

**EGM-16 · Variance harness · S**
3x runs on LLM steps, mean ± range reporting. AC: gap-precision range > 0.05 flags a warning.

**EGM-17 · Builder strawman labeling of gold case 2 · M**
Pre-label adalimumab-family case for Rosalie's correction. AC: delivered in her spreadsheet template; ambiguities flagged for her judgment rather than guessed.

**EGM-18 · Disclosure line + validated-domain gating · S**
UI shows validation status per domain neighborhood. AC: un-evaluated domains render the "unverified candidates" line verbatim from eval-framework.md.

**EGM-33 · Three gap-cell states + appraise-and-update annotation · M**
Cells carry absolute gap / synthesis gap / evidence present with study count and design visible; an existing SLR or meta-analysis annotates the cell "appraise and update" and lowers priority without suppressing the gap flag (ADR-022, extends ADR-010). Coordinate with EGM-29, whose partial-coverage states share the same legend. AC: legend shows all three gap states alongside the coverage states; a cell with primary studies and no review renders as synthesis gap; the gap-precision scoring spec states which states count as a claim before the gold case is re-scored.

**EGM-34 · Model-routing measurement on the gold set · M**
Per stage (screen, classify, gap) and per profile: Lost Evidence (1 − Sn), confusion matrix, MCC/WMCC at FN:FP 10:1, bootstrap CIs; variance harness ≥5 repeats per config; sweep reasoning effort (minimal/low/medium) and prompt inclusion bias; pin model snapshot IDs; log cost per 1,000 abstracts (ADR-024; metrics per LLM4SCREENLIT). AC: a table that picks the provider per stage from measured numbers, and a documented answer to whether minimal effort loses recall versus low or medium.

**EGM-35 · Prompt v2 experiment with adversarial gates · M**
Run the 2026-09-14 prompt audit experiment: prompt {v1, v2} × effort {minimal, low}, five repeats, pinned snapshot, on the gold set, with the 28 adversarial records from `02-evaluation/prompt-audit/` as pass/fail gates in every arm. AC: Lost Evidence with bootstrap CI per arm; false-gap rate on the CLM column and SWB row; zero absolute-negative phrasing, invented studies, patient-level datasets, or contradictions with parked titles in synthesis; a written go/no-go per prompt. Extends EGM-34.

**EGM-36 · Audit code fixes with no model risk · M**
From `02-evaluation/prompt-audit/README.md`: multinational must not count as US coverage; synthesis gaps length = candidate count and skip at zero; salvage still validates; renderer emits counts, needs_review, row review counts, coverage flags, scope; lenient screening reason truncation; reject empty decisions; pass PublicationType; first-id-wins with review_reason; plumb full_text; sentence-boundary verbatim check; cap analyst_note; "CANDIDATE GAP, verify before citing" eyebrow. AC: each item has a failing test first; the adversarial records that do not need a model (renderer, schema, matrix) pass.

**EGM-37 · ✅ Retrieval cap + relevance sort · M**
Fixed per-query ceiling (default 300, `EGM_RETRIEVAL_CAP`) on both sources; PubMed `sort=relevance` with chunked efetch; ClinicalTrials.gov `countTotal=true`, `sort=@relevance`, `nextPageToken` loop; `fetched_count` + `cap` on every `ExecutedQuery`; cache entries keyed on the sort and cap they were fetched under; Matched/Fetched columns on the provenance panel with capped and unread named separately in text (`retrievalCoverage`); NCBI Bookshelf records (`<PubmedBookArticle>`, mostly HTA reports) parsed instead of dropped. Spec: `docs/superpowers/specs/2026-09-22-retrieval-cap-design.md`; ADR-026. AC: ustekinumab run fetches all 214 of its broadest PubMed query and the CTG query reports its true total; a capped query is visible on the panel without color; stale 20-record cache entries refetch with no manual clearing; a pre-cap stored run still renders. Verified 2026-09-29 against ground truth from both sources for natalizumab (208 PubMed + 165 CTG, exact id sets) and tocilizumab (239 PubMed exact; CTG 705 capped at 300).

**EGM-38 · ⬜ Adaptive retrieval stop by screening yield · L — gated on M2**
Interleave fetch → screen per page (relevance-ordered) and stop when the include rate on two consecutive pages falls under a threshold, so broad drugs spend more and narrow ones less without a model choosing a number. Merges the retrieve/screen stage boundary (tracker, timings, SSE events all assume they are separate). AC: threshold set from gold-set recall curves, not by feel; the stopping decision is logged per query as a deterministic function of screening output; ADR entry superseding the fixed cap for the stages it replaces. Blocked by: eval harness (EGM-12+), gold set (29 Sep).

**EGM-39 · ⬜ Cap sweep in `egm eval` · S — gated on M2**
Run the gold case at `EGM_RETRIEVAL_CAP` 100 / 200 / 300 / 500 and report retrieval recall per cap, so the default stops being a guess. AC: one table in `results.jsonl` per sweep; the chosen default is re-ratified in ADR-026's successor with the number that reached recall ≥ 0.90.

## M3 — Shareable App

**EGM-19 · Map library + re-run diff · M** — AC: re-run shows added/removed/moved studies vs prior run.
**EGM-20 · Share links · M** — AC: unguessable token, read-only, revocable, no auth to view, run date prominent.
**EGM-21 · Exports · M** — matrix PNG, studies CSV, proposal-background copy block. AC: copy block includes citations with PMIDs and the candidate-gap framing.
**EGM-22 · Cell badges: grey-only, trial-in-progress · S** — AC: visually distinct per frontend.md; legend updated.
**EGM-23 · Missed-study feedback affordance · S** — AC: submission stored against run+cell; visible in an admin list.
**EGM-24 · Staleness banner (>90 days) · S**
**EGM-25 · Hosting + domain + magic-link auth · M**

## M4 — MCP

**EGM-26 · MCP server: map_evidence/get_map/list_maps · L** — AC: parity test with web-generated run passes; works in Claude/Cowork end-to-end.
**EGM-27 · MCP quickstart README · S** — AC: a stranger connects in under 10 minutes.

## later/ (parked)

Taxonomy editor UI for Rosalie · comparator matrices · PRISMA-flow export · additional disease-area gold cases · team workspaces.
