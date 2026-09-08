<!--
Changelog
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
For EACH study, assign exactly one design, one or more outcomes, and the population, geography,
and indication the STUDY ACTUALLY STUDIED.

## Taxonomy

Use ONLY the codes defined here. Definitions, boundaries, and examples below are the authority —
apply them exactly as written, including the boundary rules that route a borderline endpoint to
one row rather than another.

{{taxonomy_block}}

## Design and outcomes

- `d` — exactly ONE design code from the taxonomy above, the design that best describes the
  study's overall methodology.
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

Include `conf`, a number from 0 to 1, reflecting how confident you are in this record's design +
outcome assignment as a whole. Report it honestly — a low `conf` routes the record to human
review rather than silently entering the matrix, so under-confidence costs nothing and
overconfidence hides an error.

## Output format

Return JSON only, no other text, matching exactly:

```json
{"classifications":[{"id":"<study id>","d":"<design code>","o":["<outcome code>", "..."],"conf":0.0,"pop":"adult|pediatric|mixed|unclear","geo":"US|non-US|multinational|unclear","ind":"<text or unclear>"}]}
```

- One entry per study in the batch, using the exact `id` given.
- Compact keys only: `classifications`, `id`, `d`, `o`, `conf`, `pop`, `geo`, `ind` — no extra
  keys.
- Return complete, valid JSON. If you are at risk of running out of room, return fewer complete
  records rather than truncate a record — never emit a cut-off object.

## Studies to classify

{{studies}}
