# Retrieval cap and relevance sort — design

Date: 2026-09-22 · Status: implemented 2026-09-22, amended after live verification 2026-09-29 · Backlog: EGM-37 (this), EGM-38, EGM-39 (follow-ons) · ADR-026

## Problem

Retrieval fetches one page per query and reports the page as if it were the result set.

- PubMed ([`pubmed.ts`](../../../packages/pipeline/src/retrieval/pubmed.ts)): `esearch` with `retmax=20`, no `sort`. In the stored ustekinumab run the three PubMed queries matched **214, 122 and 52** records and returned 20 each (`apps/api/data/cache/retrieval-cache.json`). Without `sort`, E-utilities returns most-recent-first, so the 20 are the newest, not the most relevant.
- ClinicalTrials.gov ([`ctgov.ts`](../../../packages/pipeline/src/retrieval/ctgov.ts)): `pageSize=20`, no `countTotal`, no `sort`. `hit_count` falls back to `studies.length` when `totalCount` is absent, so the provenance panel shows "20" for a query that matches **290** (live probe, 2026-09-22). The v2 API returns results **unsorted by default** ("for a performance reason", per its OpenAPI spec), so the 20 are arbitrary.
- The provenance panel has a single **Hits** column. Nothing in the data model or UI records how many of the matched records were actually fetched, so a cell can read GAP because the evidence was never pulled, and the panel offers no way to notice. This is a direct feed into FM-1 (confident false gap), the register's top failure mode.

EGM-4 and EGM-5 are marked ✅ with acceptance criteria (`>= 20 candidates`) that a single page satisfies, which is how this shipped.

## Decision

A **fixed, deterministic per-query cap** (default 300, env-tunable), **relevance-sorted** results from both sources, and provenance that records matched vs fetched per query and says on the panel when a query hit the cap.

Rejected: a model deciding the cap per query or per run. Retrieval is the one deterministic stage (ADR-002, ADR-005); a model-chosen cap makes the candidate set unreproducible from the logged queries, cannot be swept against the gold set in M2 (recall ≥ 0.90 is the target that should set this number), and has no signal to act on before fetching that `hit_count` does not already provide. Deferred, not rejected: **adaptive stopping by screening yield** (EGM-38) — fetch a page, screen it, stop when the include rate on consecutive pages falls under a threshold — which is the principled version of "decide per query"; it needs the eval harness to set the threshold and merges the retrieve/screen stage boundary, so it waits for M2.

## Design

### Cap and coverage — `retrieval/cap.ts`, `@egm/shared` `retrievalCoverage`

```ts
// packages/pipeline/src/retrieval/cap.ts
export const DEFAULT_RETRIEVAL_CAP = 300;
export function parseRetrievalCap(env): number

// packages/shared/src/retrievalCoverage.ts — shared by the web panel and analyze-run
export function retrievalCoverage(q: ExecutedQuery): { capped: boolean; unread: number }
```

- `capped = hit_count > cap` — the source matched more than the ceiling.
- `unread = max(0, min(hit_count, cap) − fetched_count)` — records inside the ceiling that were matched but could not be read into a `Study`.
- A query with no `fetched_count` (pre-EGM-37 run) is neither: unknown is not zero and it is not a cap.

Neither is stored on `ExecutedQuery` (derivable fields drift).

*Amended 2026-09-29.* The first version derived one flag, `capped = hit_count > fetched_count`. The natalizumab verification run (see Verification) showed why that is wrong: three PubMed queries held fewer records than they matched while far under the cap, and that rule would have badged them "capped" and blamed the retrieval cap — a wrong named cause (FM-7), with a remedy (raise the cap) that would not have helped. The two causes are now separate.

### PubMed

- `esearch` sends `sort=relevance` and `retmax=min(cap, 10000)` (E-utilities' documented `retmax` ceiling). Returns `{pmids, count}` as today.
- `efetch` splits the id list into chunks of **100** (`EFETCH_CHUNK`), one request per chunk, one rate-limit token per request, results concatenated in id order. NCBI asks for POST above ~200 ids; 100 keeps GET URLs short and well under that. Signature unchanged.
- `retrievePubmed` unchanged in shape: `{studies, hit_count: count}`.
- `parseEfetchXml` reads **`<PubmedBookArticle>`** as well as `<PubmedArticle>`, in one pass so interleaved records keep the source's order. A Bookshelf document is titled by its `ArticleTitle` (a chapter) or, lacking one, its `BookTitle`. *Added 2026-09-29:* esearch counts these and efetch returns them; the parser skipped them. See Verification.

### ClinicalTrials.gov

- Request sends `countTotal=true`, `sort=@relevance`, and `pageSize=min(cap − fetchedSoFar, 1000)` (the v2 `pageSize` ceiling; the server clamps larger values silently rather than erroring).
- Loop: after each page, if `nextPageToken` is present and `studies.length < cap`, request the next page with `pageToken`. At the default cap this is one request for most queries; the loop exists because the server may return fewer than asked.
- `totalCount` is read from the **first page only** (the API returns it only there). A first page without `totalCount` is a `RetrievalError("parse_error")` — the `studies.length` fallback is removed; a fallback is how the current lie got in.
- The `pageSize` option is replaced by `cap`.

### Orchestration — `retrieval/index.ts`

- `RetrieveOptions.retmax` is renamed `cap` (it was already the per-query ceiling, misnamed after the esearch parameter). Default `DEFAULT_RETRIEVAL_CAP`.
- `runOneQuery` returns `{studies, hit_count}`; `retrieve` builds each `ExecutedQuery` as `{source, query_string, hit_count, fetched_count: studies.length, cap, executed_at}`.
- `RunPipelineDeps.retrievalCap?: number` is threaded through `runPipeline` → `retrieve`. `deps.ts` reads `EGM_RETRIEVAL_CAP`; a malformed or non-positive value keeps the default (same rule as `EGM_BATCH_SIZE`).

### Provenance type — `@egm/shared` `ExecutedQuery`

```ts
hit_count: number;        // matched at the source (existing)
fetched_count?: number;   // pulled into the run; absent on runs recorded before EGM-37
cap?: number;             // ceiling in force for this query; absent on pre-EGM-37 runs
```

Optional because stored runs predate them; retrieval always sets both (asserted in `index.test.ts`). The renderer treats absent as "unknown" (`—`), never as 0.

### Cache — `retrieval/cache.ts`

Key stays `(source, query_string)`. The entry gains `sort: string` (the source's literal sort parameter, exported as `PUBMED_SORT = "relevance"` from `pubmed.ts` and `CTGOV_SORT = "@relevance"` from `ctgov.ts`, so `index.ts` passes the same literal the client sends) and `cap: number` (the ceiling it was fetched under). `get` takes a third argument `{cap, sort}` and returns **null** when any of:

- `entry.sort !== sort` — a differently-ordered top-N is a different set; pre-EGM-37 entries have no `sort` and miss on this alone;
- `entry.cap` is absent — pre-EGM-37;
- `entry.hit_count > entry.cap && cap > entry.cap` — the entry was cut short by its ceiling and a larger ceiling is now wanted.

*Amended during implementation.* The first draft compared `hits.length` against `min(cap, hit_count)`. That reads an entry as stale whenever the source returns fewer parsed records than it counted — a PubMed book record the article parser skips, say — and such an entry would miss on every run and re-hit NCBI forever, which `retrieval-layer.md` forbids. Keying on the entry's own recorded cap asks the right question: *would a bigger ceiling have fetched more?*

Consequences: the five existing 20-record entries self-invalidate on the next run with no migration; lowering the cap later still serves a larger cached set (the cap is a ceiling, not a target, and `capReport` computes from true counts); an entry with `hit_count ≤ hits.length` stays valid at any cap.

### UI — `ProvenancePanel.tsx`

- The **Hits** column becomes **Matched** (`hit_count`) and **Fetched** (`fetched_count`, or `—` when absent).
- A capped row shows a text badge `capped` in the Fetched cell; a row with unread records shows `N not read`. Text, not color alone, per the three-state cell convention. A row with no `fetched_count` shows neither (unknown, not zero).
- When any row is capped, one line below the table: *"N of M queries hit the retrieval cap. Studies beyond the cap were not screened — cells they would fill may be reported as gaps."* This is the FM-1 guard.
- When any row has unread records, a separate line: *"N matched records could not be read from the source and were not screened — cells they would fill may be reported as gaps."*
- `demoRun.ts`'s Retrieve tracker count sums `fetched_count` instead of `hit_count` ("candidates" is what the bar means). Live runs already use `counts.candidates` from SSE; no event change.

### Non-goals

- No change to the retrieve/screen stage boundary, SSE events, or tracker states.
- No per-run total budget; no grey-literature sources.
- `analyze-run.ts` reports measured counts via `retrievalCoverage` and falls back to inferring from the old single-page ceiling only for pre-EGM-37 runs, saying which.

## Cost

Stored run `03a77729`: 78 candidates screened in 4.6 s (Sonnet 5, batch 12 × concurrency 4); cold retrieval 3.9 s. At cap 300 the ustekinumab case yields roughly 250 unique candidates after dedup → ~21 batches → ~15 s screening. Request count per PubMed query: 1 esearch + ≤3 efetch; per CTG query: 1–2. The 90 s p50 M1 exit criterion is not at risk.

## Testing

All against the existing fake `HttpClient` / fixtures; no network.

- `cap.test.ts` — `parseRetrievalCap` default, valid, and malformed/zero/negative.
- `retrievalCoverage.test.ts` (shared) — complete; capped; unread under the cap without being called capped; both at once; pre-EGM-37 unknown; never negative.
- `pubmed.test.ts` — Bookshelf documents: whole-book titled by `BookTitle`; chapter titled by `ArticleTitle` with abstract and DOI; interleaved order preserved.
- `pubmed.test.ts` — esearch URL carries `sort=relevance` and `retmax=300` by default; `retmax` clamps at 10,000; efetch with 250 ids issues 3 requests (100/100/50) in order and concatenates; each chunk acquires one rate-limit token.
- `ctgov.test.ts` — URL carries `countTotal=true`, `sort=%40relevance`, `pageSize`; a first page with `nextPageToken` and fewer studies than cap triggers a second request carrying `pageToken` and a reduced `pageSize`; the loop stops at cap even when a token remains; a first page without `totalCount` throws `RetrievalError` with class `parse_error`.
- `index.test.ts` — `ExecutedQuery` carries `fetched_count` and `cap`; under-cap queries have `hit_count === fetched_count`.
- `cache.test.ts` — a 20-hit entry with `hit_count 214` misses at cap 300 and hits at cap 20; a 4-hit entry with `hit_count 4` hits at cap 300; an entry with no `sort` or a different `sort` misses.
- `ProvenancePanel.test.tsx` (new) — Matched/Fetched columns; `capped` badge on a capped row only; summary line only when some row is capped; a pre-EGM-37 query renders `—` without crashing. Unread records are named as unread, never as capped.
- Existing `runPipeline` / routes tests: fixtures updated with the new fields; provenance round-trip still passes.

## Verification (2026-09-29)

Ground truth was taken from the sources directly (a standalone script sharing no code with the project: `esearch` with `retmax=10000` for the full PMID list, ClinicalTrials.gov paged on `fields=NCTId`), then compared as **exact id sets** against what the real pipeline path fetched (`expandDrug` → query builder → `retrieve`, live HTTP, cap 300).

| Drug | Source | Matched (source) | Fetched (run) | Result |
|---|---|---|---|---|
| natalizumab | PubMed, 4 queries | 18 / 1 / 63 / 126 | 18 / 1 / 63 / 126 | exact id match |
| natalizumab | ClinicalTrials.gov | 165 | 165 | exact id match |
| tocilizumab | PubMed, 4 queries | 30 / 5 / 77 / 127 | 30 / 5 / 77 / 127 | exact id match |
| tocilizumab | ClinicalTrials.gov | 705 | 300 | capped; ids a subset of the source's, exactly the cap |

**First pass failed**, which is what the test was for: natalizumab fetched 16 / 62 / 123 of 18 / 63 / 126. All six missing records were `<PubmedBookArticle>` — two CADTH pharmacoeconomic review reports, a drug class review, an HTA on stem-cell transplant, a multi-drug review, and a NICE appraisal of natalizumab *originator and biosimilar*. Economic and review evidence, in the exact domain the map serves, silently dropped at parse. Fixed (parser) and re-verified above.

Cold retrieval for natalizumab (367 candidates after dedup, no NCBI API key, 3 req/s): 7.8 s, 15.4 s, 14.5 s across three isolated runs. Two runs made while typecheck, the test suite and a second live run competed for the machine reported 521 s and 313 s; that did not reproduce in isolation and its cause was not established beyond the coincidence.

## Docs and backlog

- `docs/01-architecture/retrieval-layer.md` — "Ceiling" subsection: default, env var, sort, why deterministic, the adaptive-stopping follow-on.
- `docs/05-process/decision-log.md` — ADR-026 · Retrieval cap is a fixed, logged input, not a model decision.
- `docs/02-evaluation/failure-modes.md` — FM-1 mitigation gains the cap + panel flag.
- `docs/04-roadmap/backlog.md` — EGM-4/EGM-5 addendum (original AC satisfiable by one page); **EGM-37** this work; **EGM-38** adaptive stop by screening yield (L, gated on M2); **EGM-39** cap sweep in `egm eval` (S, gated on M2).
- `.env.example` — `EGM_RETRIEVAL_CAP`.

## Compatibility

Pre-EGM-37 stored runs render with `—` in Fetched and no cap line. Pre-EGM-37 cache entries miss on `sort` and refetch. No DB migration; `run_json` is schemaless.
