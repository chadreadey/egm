# Retrieval Layer

The single biggest credibility upgrade from M0 to M1. Web search was acceptable for a demo; a defensible map needs reproducible, logged queries against canonical biomedical sources.

## Sources, in order

1. **PubMed via NCBI E-utilities** (`esearch` → `efetch`). Free, no key required at low volume (get an API key anyway: 10 req/s vs 3). Query strategy per run (deterministic, no LLM): one boolean OR clause of drug synonyms (brand, generic, biosimilar-suffixed names), ANDed against groups of two outcome rows. Each row contributes its authored `search_terms` PubMed clause (MeSH + title/abstract), or its label as a quoted phrase when none is authored, and only rows that apply to the run's taxonomy subject are searched (ADR-029). The *executed strings are logged verbatim* into run provenance.
2. **ClinicalTrials.gov API v2** (`/api/v2/studies`). Captures ongoing/unpublished work — critical because "gap" should distinguish *nothing exists* from *trial in progress, unpublished* (matrix badge for the latter, M3).
3. **Conference-abstract sources** (broadened per B6) for work that PubMed does not index. Managed care and health economics: AMCP Nexus, AMCP Annual, ISPOR US, ISPOR Europe, ASHP Midyear. Disease-area congresses, which is where most switching data is first presented: DDW and ECCO (gastroenterology), ACR Convergence and EULAR (rheumatology), AAD (dermatology). Also sweep the journal supplements that publish these proceedings, since abstracts often surface there before anywhere else.

   This list must widen with the indication set, not stay fixed — a map covering a drug used across gastroenterology, rheumatology and dermatology needs all three congress families searched, or grey-literature recall silently varies by indication. Where a congress has no queryable source, web search remains the fallback path. Flag every record from this tier as `source_tier: "grey"` and render it visually distinct.

## Dedup & normalization

Normalize to the `Study` record (see `data-model.md`). Dedup keys, in order: PMID, DOI, NCT id, fuzzy title+year (normalized Levenshtein > 0.9). Conference abstract + later full paper: keep both, link via `supersedes` field, count once in the matrix.

## Synonym expansion

Drug names are the recall trap: ustekinumab = Stelara = Wezlana = ABP 654 = ustekinumab-auub... Use RxNorm API for brand/generic expansion and FDA Purple Book data for biosimilar families. Company development codes (ABP 654) are not expanded: no general source supplies them, and hand-adding them per drug is ruled out (ADR-025). This is ticket EGM-7 and is expected to be a top-3 source of recall gains — verify against Rosalie's gold set, which should deliberately include studies findable only under a synonym.

## Ceiling (EGM-37, ADR-026)

Every query is asked for up to **10,000 records, relevance-ordered** (`EGM_RETRIEVAL_CAP`, default the E-utilities ceiling since ADR-031; the earlier default of 300 cost 30 of 68 reachable gold studies; PubMed `sort=relevance`, ClinicalTrials.gov `sort=@relevance` — the v2 API returns studies in no order at all unless asked). PubMed: one `esearch` for the id list, `efetch` in chunks of 100. ClinicalTrials.gov: `countTotal=true`, `pageSize` up to the API's 1,000, following `nextPageToken` until the cap.

Before this, each source returned a single page of 20 and the run reported the page as the result set. The stored ustekinumab run matched 214 / 122 / 52 on its PubMed queries and 290 on ClinicalTrials.gov; it screened 20 of each. That is an FM-1 feed: a cell reads GAP because the evidence was never fetched.

Every `ExecutedQuery` now records `hit_count` (matched), `fetched_count` (pulled in) and `cap`. From those, `retrievalCoverage` (`@egm/shared`) derives two separate things: **capped** (`hit_count > cap`) and **unread** (matched inside the cap but not readable into a Study). They are different causes with different remedies — raising the cap fixes the first and does nothing for the second — so the provenance panel names each in text, per query and in a line below the table. A reader can tell "no evidence exists" from "the run stopped fetching" from "the run could not read what it fetched."

PubMed's `efetch` returns two record kinds and both are read: `<PubmedArticle>` (journal articles) and `<PubmedBookArticle>` (NCBI Bookshelf documents — in this domain mostly HTA reports: CADTH pharmacoeconomic reviews, NICE appraisals, drug class reviews). `esearch` counts both. Reading only the first kind dropped 6 of 208 matched natalizumab records, every one of them economic or review evidence.

**The cap is a fixed, logged input, never a model decision.** Three reasons. Reproducibility: the candidate set must be re-derivable from the run's recorded queries alone. Tunability: M2's recall ≥ 0.90 target should set this number by sweeping the gold case at 100/200/300/500 (EGM-39), which only works for a fixed input. Signal: before fetching, the only evidence is `hit_count`, which a rule reads as well as a model; after fetching, the useful signal is how relevant the last page was — and that is the screening step's output, not a separate judgment. The principled adaptive version — fetch a page, screen it, stop when the include rate on consecutive pages falls under a threshold — is EGM-38, gated on the eval harness that would set the threshold.

## Budget & caching

Cache `(query_string, source) → hits` for 7 days. A repeated demo run must not re-hit NCBI. Respect NCBI rate limits and set a descriptive User-Agent/tool+email per their policy.

An entry also records the `sort` and `cap` it was fetched under. It is served only when the sort matches and it was not cut short by a ceiling smaller than the one now requested (`hit_count > entry.cap` and a larger cap wanted → refetch). Entries from before EGM-37 recorded neither and refetch once.
