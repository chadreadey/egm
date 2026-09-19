<!--
Changelog
  v3: `results` sharpened. Measured on a 78-record ustekinumab corpus under v2: Claude Sonnet 5
  answered `unclear` for 18 of the 20 trial registrations, where Haiku 4.5 and GPT-5 both read
  them as `planned_only` (23% unclear on this field against ~1%). The definition never said what
  to do with a registration that has no results section, so "I could not tell" was a defensible
  reading of an underspecified rule. No sheet row reads `results` today, so this cost nothing
  yet — it would have, the moment one did.
  v2 (prompt-contracts-v2, Phase 1): observations, not decisions. The model reports five closed
  enums per record describing what the abstract says; inclusion is decided in code by the
  screening sheet (packages/pipeline/src/stages/screenSheet.ts). Free-text reasons removed — a
  single over-length reason used to fail the whole batch's schema and quarantine it.
  v1 (EGM-8): batched include/exclude with a <= 120-char reason.

Placeholders
  {{synonyms}}  - newline- or comma-separated synonym / biosimilar-family names for the drug
                  under study, injected verbatim (never re-derived by the model).
  {{studies}}   - a JSON array of this batch's candidate studies, each
                  {"id","title","abstract","year"}. Rendered per batch.
-->

# Read candidate records

You are reading candidate records for an Evidence Gap Map. For EACH record in the batch, report
what the title and abstract say, using the fixed values below. You are not deciding whether a
record belongs in the map — do not try to. Report only what the text supports.

## Drug under study

The drug and every name it may appear under (brand, generic/INN, and — for a biologic — every
biosimilar in its family):

{{synonyms}}

Any of these names counts as the drug under study.

## Fields

**`record_type`** — what kind of record this is.
- `study` — a report of research: a trial, observational analysis, review, or model.
- `registration` — a trial registry entry describing a study (planned, ongoing, or completed).
- `notice` — an editorial, commentary, letter, erratum, retraction, news item, or conference
  announcement with no study behind it.
- `unclear`

**`human_subjects`** — does the research involve people (patients, volunteers, or data about
people)? Reviews and models of human data count as `yes`.
- `yes` · `no` (animal, in-vitro, bench, or purely chemical work) · `unclear`

**`drug_role`** — how the drug under study appears.
- `intervention` — the drug is what is being studied.
- `comparator` — the drug is the comparison arm.
- `switched_from` / `switched_to` — the study is about switching away from / onto the drug
  (including between an originator and its biosimilars).
- `one_arm_of_many` — the drug is one of several treatments analysed side by side.
- `class_only` — the record names the drug's class (e.g. "IL-12/23 inhibitors") but never the
  molecule or any of the names above.
- `absent` — the drug under study does not appear at all.
- `unclear`

**`evidence_type`** — the study design as described.
- `trial_randomized` · `trial_nonrandomized` (single-arm, open-label without randomization)
- `cohort` (prospective or retrospective, including registries and EHR data)
- `claims` (insurance, pharmacy-benefit, or administrative-database analysis)
- `cross_sectional` (survey or single-time-point analysis not using claims)
- `case_series` · `case_report`
- `pk_bioequivalence` (pharmacokinetic, bioequivalence, or biosimilarity comparison)
- `review_systematic` (systematic review or meta-analysis)
- `review_narrative` (a review without a systematic search)
- `economic_model` (cost-effectiveness, budget-impact, or other modelled analysis)
- `unclear`

**`results`** — does this record state findings, or only describe a study that will produce them?
- `reported` — the record states findings: numbers, effect estimates, or a stated conclusion
  drawn from data. A review reporting what other studies found is `reported`.
- `planned_only` — the record describes a study without reporting its findings. **A trial
  registration with no results section is `planned_only`, whatever its recruitment status** —
  a completed trial that has not posted results still reports none here. Protocols and
  design papers are `planned_only` too.
- `unclear` — only when the record genuinely does not let you tell. Absent findings are not
  unclear: a record that plainly states none is `planned_only`.

## Using `unclear`

Use `unclear` whenever the title and abstract do not let you tell. A thin or missing abstract is
a reason to say `unclear`, never a reason to guess. `unclear` is always a valid answer and is
never penalised; a confident wrong value is.

## Output format

Return JSON only, no other text, matching exactly:

```json
{"observations":[{"id":"<record id>","record_type":"...","human_subjects":"...","drug_role":"...","evidence_type":"...","results":"..."}]}
```

- One entry per record in the batch, using the exact `id` given.
- Every field is required and must be one of the values listed above, spelled exactly.
- No extra keys, no explanations.
- Return complete, valid JSON. If you are at risk of running out of room, return fewer complete
  records rather than truncate a record — never emit a cut-off object.

## Records

{{studies}}
