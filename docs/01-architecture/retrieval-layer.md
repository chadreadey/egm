# Retrieval Layer

The single biggest credibility upgrade from M0 to M1. Web search was acceptable for a demo; a defensible map needs reproducible, logged queries against canonical biomedical sources.

## Sources, in order

1. **PubMed via NCBI E-utilities** (`esearch` → `efetch`). Free, no key required at low volume (get an API key anyway: 10 req/s vs 3). Query strategy per run: generate 3–5 boolean queries combining drug synonyms (brand, generic, biosimilar suffix codes) x indication MeSH terms x outcome-domain vocabularies. LLM generates candidate queries; the *executed strings are logged verbatim* into run provenance.
2. **ClinicalTrials.gov API v2** (`/api/v2/studies`). Captures ongoing/unpublished work — critical because "gap" should distinguish *nothing exists* from *trial in progress, unpublished* (matrix badge for the latter, M3).
3. **Conference-abstract sources** (broadened per B6) for work that PubMed does not index. Managed care and health economics: AMCP Nexus, AMCP Annual, ISPOR US, ISPOR Europe, ASHP Midyear. Disease-area congresses, which is where most switching data is first presented: DDW and ECCO (gastroenterology), ACR Convergence and EULAR (rheumatology), AAD (dermatology). Also sweep the journal supplements that publish these proceedings, since abstracts often surface there before anywhere else.

   This list must widen with the indication set, not stay fixed — a map covering a drug used across gastroenterology, rheumatology and dermatology needs all three congress families searched, or grey-literature recall silently varies by indication. Where a congress has no queryable source, web search remains the fallback path. Flag every record from this tier as `source_tier: "grey"` and render it visually distinct.

## Dedup & normalization

Normalize to the `Study` record (see `data-model.md`). Dedup keys, in order: PMID, DOI, NCT id, fuzzy title+year (normalized Levenshtein > 0.9). Conference abstract + later full paper: keep both, link via `supersedes` field, count once in the matrix.

## Synonym expansion

Drug names are the recall trap: ustekinumab = Stelara = Wezlana = ABP 654 = ustekinumab-auub... Use RxNorm API for brand/generic expansion and FDA Purple Book data for biosimilar families. Company development codes (ABP 654) are not expanded: no general source supplies them, and hand-adding them per drug is ruled out (ADR-025). This is ticket EGM-7 and is expected to be a top-3 source of recall gains — verify against Rosalie's gold set, which should deliberately include studies findable only under a synonym.

## Budget & caching

Cache `(query_string, source) → hits` for 7 days. A repeated demo run must not re-hit NCBI. Respect NCBI rate limits and set a descriptive User-Agent/tool+email per their policy.
