# Search gold set

This folder tests one thing: **does the gap mapper's search find the studies that a published systematic review included?** It is the cheap first layer of evaluation. It needs no labels for study design, outcome or population. It only needs IDs, so it can grow quickly.

Each case takes one open-access review, keeps the included studies for one drug, and records the review's own search (databases, date, strings) so a reader can see what a careful human search looked like.

## Folder layout

| Path | What it holds |
|---|---|
| `cases/<case_id>.json` | One gold case: the review and its included studies with verified IDs. |
| `runs/<run-name>/<case_id>.json` | What a search returned for that case. `mode` says whether it is live or simulated. |
| `results/<run-name>.md` and `.json` | The scored report for one run folder. |

Scorer: `packages/eval/src/search/`. Live runner: `packages/pipeline/src/searchgold/`.

## The six cases

| Case | Review | Studies | With a PubMed or registry ID | Grey literature | Headline |
|---|---|---|---|---|---|
| `infliximab-ctp13-ibd-switch` | Bernard 2020, Dig Dis Sci (PMID 31970610) | 49 | 24 | 27 | yes |
| `etanercept-sb4-rwe` | Ebbers 2019, Rheumatol Ther (PMID 31385263) | 31 | 8 | 23 | yes |
| `evolocumab-cost-effectiveness` | Ghadimi 2024, Curr Ther Res Clin Exp | 16 | 16 | 0 | yes |
| `dupilumab-ad-cost-effectiveness` | Heinz 2023, Pharmacoeconomics (PMID 37392363) | 11 | 6 | 8 | yes |
| `semaglutide-obesity-rcts` | Gao 2022, Front Pharmacol (PMID 36188627) | 8 | 8 | 0 | yes |
| `adalimumab-biosimilars-ra-narrative` | Lu 2021, Front Immunol | 13 | 12 | 2 | no (narrative review, no reported search) |

The infliximab and etanercept cases are biosimilar cases where records name the product by brand or code (Inflectra, Remsima, CT-P13, Benepali, SB4). They are also the conference-abstract cases. The dupilumab case is the HTA-report case (NICE, CADTH, ICER).

## Case file

```jsonc
{
  "case_id": "evolocumab-cost-effectiveness",
  "schema_version": 1,
  "headline": true,                       // false keeps the case out of the headline averages
  "drug": { "query_name": "evolocumab", "also_known_as": ["Repatha", "AMG 145"] },
  "indication": "...",
  "scope_note": "...",                    // which of the review's studies were kept, and why
  "review": {
    "citation": "...", "pmid": "...", "pmcid": "...", "doi": "...",
    "review_type": "systematic",
    "search_date": "2023-03",
    "databases": ["PubMed", "Embase", "..."],
    "search_strings": ["..."],            // as printed in the review, or a pointer to its supplement
    "limits": "...",
    "included_count_stated": "16"
  },
  "items": [ /* one per included study, below */ ]
}
```

Each item:

| Field | Meaning |
|---|---|
| `item_id` | `<case_id>:<the review's reference number>` |
| `label`, `title` | First author, year and a short description; the title when known. |
| `ids.pmid`, `ids.nct`, `ids.doi` | IDs a database search can return. Only IDs that were looked up and matched are recorded. |
| `related_ids` | Other IDs worth keeping (NCBI Bookshelf, a sister publication). Not used for scoring. |
| `kind` | `journal_article`, `conference_abstract`, `letter` or `hta_report`. |
| `grey` | True for conference abstracts and HTA reports. |
| `synonym_only` | True when the PubMed title and abstract never use the generic name, checked with `<generic>[tiab]`. These are the studies only a brand, code or class name can find by text (MeSH indexing sometimes rescues them). null when there is no PMID. |
| `verification` | `status` is `verified` (ID looked up in Europe PMC or ClinicalTrials.gov and it matches the review's reference) or `citation_only` (the review cites it but there is no database ID to look up). `method` and `checked_at` say how and when. |

## Run file

```jsonc
{
  "schema_version": 1,
  "case_id": "...",
  "mode": "live",                         // or "simulated". The scorer refuses to mix the two.
  "captured_at": "2026-11-18",
  "provenance": "how these numbers were produced",
  "queries": [
    {
      "source": "pubmed",                 // or "clinicaltrials.gov"
      "query_string": "...",              // exactly what was sent
      "cap": 300,
      "hit_count": 10452,                 // total matches before the cap
      "retrieved_ids": ["..."] ,          // the capped result, or null if not captured
      "gold_ids_within_cap": ["..."],     // gold IDs inside the cap; null = not checked
      "gold_ids_reachable": ["..."]       // gold IDs matching the query at all (optional)
    }
  ],
  "diagnostics": {
    "pubmed_reachable": [],                                   // gold PMIDs any query matches, cap ignored
    "pubmed_drug_clause_matches_but_outcome_filters_drop": [],
    "pubmed_drug_clause_misses": [],
    "ctgov_reachable": []
  }
}
```

## What the scorer reports

A study counts as **found** when its PMID is inside the capped result of any PubMed query, or its NCT ID is inside the capped result of the ClinicalTrials.gov query. Each share below is printed with its parts, for example "25% (29 of 115)", so the arithmetic can be checked.

| Measure | Formula | In plain English |
|---|---|---|
| Recall | found ÷ all included studies | Of the studies the review included, the share our search put in front of a screener. |
| Indexed recall | found ÷ studies with a PMID or NCT ID | The same, leaving out studies no database search could ever return (most conference abstracts). |
| Reachable recall | found ÷ studies the full query matches | Only studies our query matches at all. Anything short of 100% here is what the 300-record cap threw away. |
| Grey literature recall | found grey ÷ grey | Conference abstracts and HTA reports only. |
| Brand or code name only | found ÷ studies with `synonym_only` true | Studies whose PubMed text never uses the generic name. |
| Lost to the cap | count | Studies the query matches that rank below the top 300 by relevance. |
| Pooled (micro) | sum of found ÷ sum of studies, across cases | Every study counts once, so big reviews weigh more. |
| Average per case (macro) | mean of each case's recall | Every review counts once, so one big review cannot dominate. |

Headline numbers use only cases with `headline: true`. A share with nothing to measure prints as n/a, never 0%.

Every miss gets one reason:

| Reason | Meaning |
|---|---|
| `no_database_id` | No PMID and no NCT ID, so neither database can return it. |
| `drug_name_miss` | The drug-name part of the query does not match the record. |
| `outcome_filter_miss` | The drug name matches, but none of the outcome filters do. |
| `beyond_cap` | It matches a query but ranks below the per-query cap. |
| `not_checked` | It matches a query whose capped result nobody checked. |
| `not_retrieved` | It has an ID, matches nothing, and the run records no diagnosis. |

## How to run it

Score an existing run folder (no network):

```
pnpm exec tsx packages/eval/src/search/cli.ts --cases eval/search/cases --runs eval/search/runs/live-2026-11-18-browser --report eval/search/results/live-2026-11-18-browser.md --json eval/search/results/live-2026-11-18-browser.json
```

Run the pipeline's own search live, from a machine that can reach NCBI and ClinicalTrials.gov, then score it:

```
NCBI_EMAIL=you@example.com pnpm exec tsx packages/pipeline/src/searchgold/cli.ts --cases eval/search/cases --out eval/search/runs/live-$(date +%F)
pnpm exec tsx packages/eval/src/search/cli.ts --cases eval/search/cases --runs eval/search/runs/live-$(date +%F) --report eval/search/results/live-$(date +%F).md
```

`NCBI_API_KEY` is optional and raises the NCBI rate limit from 3 to 10 requests a second.

## The 2026-11-18 run

`runs/live-2026-11-18-browser/` is **live**: every number came from real PubMed and ClinicalTrials.gov responses on 2026-11-18. The cloud machine that built this set cannot reach either API from code, so the requests were sent by hand through a browser, using the exact query strings `buildQueriesForSubject` produces (fixture-only synonym expansion, cap 300, relevance sort). It is not an end-to-end run of the node pipeline. The runner above does that, and its first run should reproduce these numbers within a day or two of database drift.

A few per-query lists were not read where they could not change the result (every reachable gold study was already found through another query). Those queries carry `gold_ids_within_cap: null` and a note.

## Adding a case

1. Pick an open-access review with an included-studies table and a reported search.
2. Copy the review's search date, databases and strings into `review`.
3. For each included study, look up its PMID (Europe PMC or PubMed) and NCT ID (ClinicalTrials.gov), and record only IDs whose author, year and title match. Abstracts with no PubMed record stay as `citation_only` with no IDs.
4. Check `synonym_only` with a PubMed search of `<generic>[tiab] AND (<pmid>[uid] OR ...)`.
5. Run the live runner for the case with `--case <case_id>`, then score.
