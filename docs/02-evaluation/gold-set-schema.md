# Gold Set Schema

`gold-set-spec.md` says *what to label and why*. This says **exactly what a labeled case looks
like**, field by field, so the spreadsheet she fills, the JSON the harness reads, and the metrics
the scorer computes are the same object in three forms. Ingestion (EGM-13) validates against
this; anything failing validation is rejected loudly, never coerced.

Everything is labeled against **taxonomy v1** (ratified). A gold case pins its taxonomy version;
if the taxonomy changes later, gold cases migrate explicitly and the migration is logged.

---

## 1. Case-level

| Field | Type | Rule |
|---|---|---|
| `case_id` | slug | stable forever, e.g. `adalimumab-all-indications` |
| `drug` | string | generic name |
| `indication_scope` | `"all"` \| list | `all` per ADR-013; a restricted list must say why |
| `taxonomy_version` | string | `v1` — frozen at labeling time |
| `labeled_by` / `labeled_at` | string / date | provenance |
| `notes` | string | anything that resisted the schema — read during error review |

## 2. Study rows

One row per study she says belongs on the map. **Target ~30 per case** (floor 20, ceiling 40);
breadth over depth when the drug spans many indications — 2–3 studies per indication, not 30 on
one. Below ~20, retrieval recall has a denominator too small to interpret: one miss swings it
several points. Above ~40, most additions land in cells that already have evidence.

**Composition beats count.** The >= 3 `synonym_only` and >= 2 `grey` rows are non-negotiable at
any total — 20 studies including them test more than 40 without them.

| Field | Type | Rule |
|---|---|---|
| `ref` | string | citation as she has it — free text is fine |
| `pmid` / `doi` / `nct_id` | string? | at least **one identifier** required, or the study cannot be matched to a retrieved record and is unscoreable. Exception: a conference abstract that has none may carry its exact `title`, which the scorer matches (normalized, exact) only when the row has no identifier |
| `design_verbatim` / `design_fit` | string? / enum? | optional: the study's own words for its design, and how well `design` fits them (`exact` `approximate` `poor`) |
| `year` | int | |
| `design` | enum | exactly one of `RCT COH CLM XS SLR ECON` |
| `outcomes` | enum list | one or more of `EFF PER SWB SAF IMM HCRU COST PRO`; **non-empty** |
| `population` | enum | `adult` `pediatric` `mixed` `unclear` |
| `geography` | enum | `US` `non-US` `multinational` `unclear` |
| `indication` | string | which indication the study was in |
| `must_find` | bool | **true** = a preceptor would fault the tool for missing it. False = genuine obscurity; scores as bonus recall, never as a penalty |
| `synonym_only` | bool | findable only under a brand / biosimilar-suffix name. **>= 3 per case** — this is the retrieval stress test |
| `source_tier` | enum | `indexed` `trials_registry` `grey`. **>= 2 `grey`** per case (conference abstracts) |
| `notes` | string? | ambiguity, classification difficulty, anything odd |

**Why identifiers are mandatory.** Scoring asks "did the pipeline retrieve this study?" That
comparison is done on identifiers. A row with only a free-text citation cannot be matched
automatically, so it either silently scores as a miss — understating the tool — or requires hand
adjudication that quietly becomes optional. Neither is acceptable in a number the project intends
to publish.

## 3. True gaps

**This is the higher-value half of the labeling and the faster half.** Gap-claim precision — the
95% ship gate — is scored on cells, not studies: 8 outcome rows x 4 primary-evidence columns =
**32 scoreable cells per case**, pre-populated in the template so the pass is mechanical. If time
runs short, priority order is: cell statuses first, then the stress-test studies, then general
study coverage. A case with 20 studies and a complete cell pass is worth more than 40 studies
with the cells half-labeled.

Cells she is confident are empty. **Confidence rule: only mark a true gap if she would state it
in a manuscript.** Everything else is `unknown`.

| Field | Type | Rule |
|---|---|---|
| `outcome` / `design` | enum | the cell |
| `status` | enum | `confident_empty` \| `unknown` |
| `notes` | string? | why she is confident, or why she isn't |

**`unknown` cells are excluded from gap-precision scoring entirely.** They are not counted as
gaps and not counted as evidence. This is deliberate: a metric that forces a labeler to guess
manufactures its own denominator, and the honest move is a smaller denominator with real
confidence behind it. Expect a substantial share of cells to be `unknown` — that is the schema
working, not a labeling failure.

**Only primary-evidence cells are scoreable as gaps** (`RCT` `COH` `CLM` `XS`). `SLR` and `ECON`
never suppress a gap flag, so a gap claim in those columns has no meaning and is rejected at
ingestion.

## 4. Derived, never labeled

She does **not** hand-label these; the scorer computes them and mismatches are findings:

- **Payer gaps** — any outcome whose `CLM` cell is `confident_empty`. Derived, so her labels stay
  simple and the concept stays consistent.
- **Partial coverage** — a cell whose studies cover only some population / geography / indication
  values. Derived from the study rows.

## 5. What each field scores

| Field | Metric it feeds |
|---|---|
| `must_find` + identifiers | retrieval recall (target >= 0.90) |
| all study rows | screening F1, over-exclusion rate |
| `design`, `outcomes` | classification accuracy, outcome F1 |
| `population`, `geography`, `indication` | facet accuracy; partial-coverage correctness |
| `true_gaps` where `confident_empty` | **gap-claim precision (>= 0.95, the ship gate)** |
| `synonym_only` | synonym expansion (EGM-7) — isolates retrieval's biggest known failure |
| `source_tier: grey` | grey-literature recall |
| `notes` | error-review sessions and taxonomy v2 |

## 6. Ingestion validation (EGM-13)

Reject, with the offending row named — never coerce, never drop silently:

1. `design` or any `outcomes` value not in taxonomy v1 → reject
2. empty `outcomes` → reject
3. no identifier on a study row → reject
4. `taxonomy_version` missing or mismatched → reject
5. gap claimed in `SLR` or `ECON` → reject
6. fewer than 3 `synonym_only` or fewer than 2 `grey` rows → **warn**, do not reject (a real case may lack them; the eval report must then state that the stress test did not fire)
7. duplicate identifier within a case → reject

## 7. JSON shape

```json
{
  "case_id": "adalimumab-all-indications",
  "drug": "adalimumab",
  "indication_scope": "all",
  "taxonomy_version": "v1",
  "labeled_by": "…", "labeled_at": "2026-09-29",
  "studies": [{
    "ref": "Smith 2023, J Crohns Colitis",
    "pmid": "37…", "year": 2023,
    "design": "COH", "outcomes": ["PER", "SWB"],
    "population": "adult", "geography": "non-US", "indication": "Crohn's disease",
    "must_find": true, "synonym_only": false, "source_tier": "indexed",
    "notes": ""
  }],
  "true_gaps": [
    {"outcome": "PRO", "design": "CLM", "status": "confident_empty", "notes": "…"},
    {"outcome": "IMM", "design": "XS",  "status": "unknown",         "notes": "…"}
  ],
  "notes": ""
}
```

## 8. Handoff

She fills `02-evaluation/goldcase-template.xlsx` (dropdowns enforce every enum at entry, so
invalid values are hard to type in the first place). The builder converts to JSON and **she
reviews the conversion once** — a silent conversion error would corrupt the metric the whole
project rests on.
