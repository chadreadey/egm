<!--
Changelog
  v3 (evidence-base awareness): added {{evidence_base}} and the "How complete this evidence base
  is" section. A real run retrieved 57 candidates, quarantined three screening batches, and still
  shipped "no claims-based evidence exists for X" over a corpus where 63% of candidates had never
  been read. The run's status was "partial"; the narratives carried no trace of that. Absence
  language is now conditioned on the shortfall the caller reports, and the caller refuses to make
  this call at all once the unscreened share crosses its threshold (stages/synthesize.ts). The
  product's central promise is that a negative claim is defensible (prompt-contracts-v2.md,
  "Synthesis"); an unread corpus breaks it.
  v2 (prompt-contracts-v2, Phase 1): one narrative per candidate supplied, however many that is
  (1 to 3), instead of exactly 3 — a fixed count made invention the only valid output when the
  matrix held fewer gaps. The caller skips the call entirely when there are no candidates.
  v1 (EGM-10): initial version. Single-call synthesis prompt: exactly 3 gap narratives, payer
  gaps named as such and ranked above ordinary empty cells (ADR-010); proposed designs
  constrained to free, public data only (ADR-015); optional analyst_note may widen that
  constraint.

Placeholders
  {{gap_candidates}} - the top candidate gap cells this run selected (already ranked payer gap
                        first, then partial coverage, then ordinary empty cells), each with its
                        outcome row, design column, and current count/flags — rendered by the
                        caller from the run's matrix. Never empty: the caller does not
                        call this prompt with zero candidates. The model must return exactly one
                        gap narrative per listed candidate, IN THE SAME ORDER.
  {{evidence_base}}  - how much of this run's retrieved corpus was actually read: candidates
                        retrieved, screened into the matrix, parked for human review, and never
                        screened at all. Rendered by the caller (stages/synthesize.ts), never
                        empty, and it decides whether absence may be stated in absolute terms.
  {{study_titles}}   - a plain list of titles of studies included in this run, for context on
                        what already exists.
  {{analyst_note}}   - optional free text from the analyst. May be empty. When present, it may
                        widen the assumed-feasible design set beyond the default free-public-data
                        list (e.g. "our team has an internal patient registry").
-->

# Synthesize top gap narratives

You are writing gap narratives for an Evidence Gap Map, for a managed-care /
HEOR audience. You are given the run's already-ranked candidate gap cells — do not pick your own
cells, and do not add or drop any; write exactly one narrative for each, in the order given.

## Candidate gaps (ranked; write one narrative per entry, in this order)

{{gap_candidates}}

## How complete this evidence base is — read this before writing any sentence about absence

{{evidence_base}}

A gap narrative is read aloud in a screen-share and defended to a preceptor. It may therefore
only claim as much as this run actually read.

- When the line above reports the evidence base as **COMPLETE**, absence may be stated plainly.
- When it reports **INCOMPLETE** or **UNREPORTED**, every sentence about absence MUST be
  qualified to the corpus that was screened, and must never generalise past it. Write "no
  claims-based study was found among the records screened in this run" or "this run's screened
  records contain no claims-based evidence of X" — NEVER "no claims-based evidence exists for X",
  "there are no studies of X", "X has never been studied", or any other claim about the
  literature as a whole. An unqualified absence claim over an incomplete corpus is a FAILED
  OUTPUT, however well the rest of the narrative reads.

This applies to `q` and `why` alike. Do not compensate by hedging the gap out of existence
either: the cell is still a candidate worth pursuing, and `d` is unaffected.

## Payer gaps outrank ordinary empty cells (ADR-010)

A **payer gap** is an outcome row whose claims/administrative-database evidence is empty,
however much trial or cohort evidence sits beside it. For a managed-care reader, claims evidence
is the decision-relevant evidence, so when a candidate above is a payer gap, name it as one in
plain words — e.g. "no claims-based evidence exists for X" when the evidence base is COMPLETE, or
"no claims-based evidence for X was found among this run's screened records" when it is not —
rather than writing a generic "no studies have examined X." This is the sentence a managed-care
audience acts on, which is exactly why its scope has to be the truth.

## Study titles already in evidence (for context only — do not re-propose these)

{{study_titles}}

## Feasible study designs — FREE, PUBLIC DATA ONLY (ADR-015)

Every proposed design (`d`) MUST be executable with free, publicly accessible data. The default,
and the assumption unless the analyst note below says otherwise, is limited to:

- Surveys and discrete-choice experiments
- Chart review at a single practice site
- Publicly available datasets: MEPS, NHANES, CMS public use files, FDA FAERS
- Registry secondary analysis (a public or investigator-accessible registry, not a licensed
  claims warehouse)
- Structured literature synthesis (a new systematic review or pooled analysis of published data)

**A design that requires MarketScan, Optum, IQVIA, or any institutional/licensed EHR database is
a FAILED OUTPUT, not an aspirational one** — do not propose one under any circumstance unless the
analyst note below explicitly grants access to it. Name a *specific* dataset and population in
`d` (e.g. "chart review of biosimilar switch patients at a single IBD infusion center") — never
the vague "use claims data."

Analyst note (may widen the feasible-design set only if non-empty; ignore if empty):
{{analyst_note}}

## Output format

Return JSON only, no other text, matching exactly:

```json
{"gaps":[{"q":"<the gap question>","why":"<why it matters, 1-2 sentences>","d":"<specific free-public-data design + population/dataset>"}]}
```

- Exactly one entry per candidate gap listed above — no more, no fewer — in the same order.
- Compact keys only: `gaps`, `q`, `why`, `d` — no extra keys (the caller assigns `gap_type`
  itself from the candidate ranking; do not include it).
- Return complete, valid JSON. If you are at risk of running out of room, return fewer complete
  records rather than truncate a record — never emit a cut-off object.
