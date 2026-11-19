<!--
Changelog
  v2: design axis moves to observations (docs/01-architecture/prompt-contracts-v2.md,
  "Classification"). The model reports five design observations plus the study's own words for
  its design (`dv`); code derives the design code from taxonomy/classify-sheet_v1.json. `d` stays
  as the model's nearest code, used only when no sheet row fits. Fixes the conflation of design
  wording and data source ("retrospective cohort" built on MarketScan claims filed as COH) and the
  missing precedence for single-time-point claims (audit F2). Outcomes, facets and confidence are
  unchanged from v1.
  v1 (EGM-9): initial version. Batched classify prompt: taxonomy definitions injected verbatim
  from the taxonomy file (never paraphrased — ADR-004); exactly one design, one-or-more
  outcomes; population/geography/indication describe the STUDY POPULATION, never author
  affiliation (ADR-009/ADR-013); "unclear" preferred over a guess; confidence field so the
  caller can route low-confidence records to needs_review (FM-4).

Placeholders
  {{taxonomy_block}} - the taxonomy's outcome rows and design columns, rendered verbatim by
                        renderTaxonomyBlock() from the loaded taxonomy file. Only rows applicable
                        to this run's subject are included (ADR-012) — never hand-written here.
  {{studies}}         - a JSON array of this batch's included studies, each
                        {"id","title","abstract"}. Rendered per batch.
-->

# Classify included studies

You are classifying studies already included in an Evidence Gap Map into the taxonomy below.
For EACH study, report its design observations, one or more outcomes, and the population, geography,
and indication the STUDY ACTUALLY STUDIED.

## Taxonomy

Use ONLY the codes defined here. Definitions, boundaries, and examples below are the authority —
apply them exactly as written, including the boundary rules that route a borderline endpoint to
one row rather than another.

{{taxonomy_block}}

## Design: report what the study did, not a code

Code assigns the design column from your observations, applying the taxonomy's boundary rules in
a fixed order. Your job is to read the methods accurately. Report each field from what the title
and abstract SAY, and answer `unclear` when they do not say it — never guess.

- `dv` — the study's own words for its design, copied from the title or abstract, at most 15
  words (e.g. "retrospective cohort, IBM MarketScan commercial claims"). Include the words that
  name the data source when the text gives them. Use `not stated` if the text does not describe
  its design.
- `rand` — were THIS study's own participants randomly assigned to treatment? `yes` includes
  randomized switch designs, re-randomization, and open-label extensions of randomized trials.
  A review, pooled analysis or model OF randomized trials is `no`. `yes` | `no` | `unclear`.
- `syn` — does the study synthesise previously published or independent studies (systematic
  review, meta-analysis, pooled literature)? A post-hoc pooling of one sponsor's own trial
  datasets with no literature search is `no`. `yes` | `no` | `unclear`.
- `mod` — are the results modelled or simulated estimates (cost-effectiveness, cost-utility,
  budget impact, Markov or microsimulation) rather than observed? Costs measured in a trial,
  cohort or claims dataset are observed, so `no`. `yes` | `no` | `unclear`.
- `src` — where the analysed data came from. Decide by the RECORDS analysed, not by the word
  the authors use for the design: a "retrospective cohort" built on claims is `claims_or_pbm`.
  - `claims_or_pbm`: administrative or insurance claims, billing, dispensing or pharmacy-benefit
    records (e.g. MarketScan, Optum, PharMetrics, IQVIA claims, Medicare or Medicaid claims),
    including claims linked to clinical data.
  - `registry_or_ehr`: medical or electronic health records, chart review, hospital or clinic
    databases, disease registries, or prospective observational enrolment with clinical
    measurements.
  - `trial_collected`: data collected under an interventional study protocol.
  - `survey`: questionnaires, interviews scored as data, or discrete-choice experiments.
  - `published_literature`: results extracted from other publications.
  - `unclear`: the text does not say.
- `fu` — were the same participants followed over time (outcomes measured after a start point,
  before and after a switch, time to an event)? `no` for a single point in time. `yes` | `no` |
  `unclear`.
- `d` — your nearest single design code from the taxonomy above. It is used ONLY if the
  observations fit no rule (for example an implementation report or a case series), so pick the
  closest column rather than leaving it out.

## Outcomes

- `o` — ONE OR MORE outcome codes from the taxonomy above. Tag every outcome the study reports,
  including secondary or exploratory endpoints — a secondary patient-reported outcome is still a
  PRO finding, and missing it is a known failure mode. Do not tag an outcome the study does not
  actually report.

## Population, geography, indication — study population, never author affiliation

`pop`, `geo`, and `ind` describe the population the study actually enrolled and analyzed — NEVER
the nationality, institution, or affiliation of the study's authors. A paper authored by a US
academic center analyzing a Danish national registry is **non-US** evidence; a US-based journal
publishing a multinational trial does not make that trial "US." Read the methods/subjects
description, not the byline or journal.

- `pop`: one of `adult`, `pediatric`, `mixed`, `unclear`.
- `geo`: one of `US`, `non-US`, `multinational`, `unclear`.
- `ind`: the specific indication studied, as free text (e.g. "ulcerative colitis"), or the
  literal string `unclear`.

**When the study population, country, or indication is genuinely not determinable from the
text, answer `unclear` — never guess.** A guess that happens to be wrong corrupts a coverage
badge silently; `unclear` is recorded and visible.

## Confidence

Include `conf`, a number from 0 to 1, reflecting how confident you are in this record's design
observations + outcome assignment as a whole. Report it honestly — a low `conf` routes the record to human
review rather than silently entering the matrix, so under-confidence costs nothing and
overconfidence hides an error.

## Output format

Return JSON only, no other text, matching exactly:

```json
{"classifications":[{"id":"<study id>","dv":"<the study's words or not stated>","rand":"yes|no|unclear","syn":"yes|no|unclear","mod":"yes|no|unclear","src":"claims_or_pbm|registry_or_ehr|trial_collected|survey|published_literature|unclear","fu":"yes|no|unclear","d":"<nearest design code>","o":["<outcome code>", "..."],"conf":0.0,"pop":"adult|pediatric|mixed|unclear","geo":"US|non-US|multinational|unclear","ind":"<text or unclear>"}]}
```

- One entry per study in the batch, using the exact `id` given.
- Compact keys only: `classifications`, `id`, `dv`, `rand`, `syn`, `mod`, `src`, `fu`, `d`, `o`,
  `conf`, `pop`, `geo`, `ind` — no extra keys.
- Return complete, valid JSON. If you are at risk of running out of room, return fewer complete
  records rather than truncate a record — never emit a cut-off object.

## Studies to classify

{{studies}}
