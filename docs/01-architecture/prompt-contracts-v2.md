# Prompt Contracts v2: Observations, Owned Sheets, Computed Claims

**Status:** design agreed 16 September 2026. Phase 1 implemented 16 September 2026 (screening observations with provisional sheet rows in `packages/pipeline/src/stages/screenSheet.ts`, candidate-count synthesis, validated salvage); a real-model run at scale has not yet confirmed it. Phase 2's classification half implemented 18 November 2026 (ADR-030: design observations in `prompts/classify.v2.md`, the provisional sheet in `taxonomy/classify-sheet_v1.json`, executed by `packages/shared/src/designSheet.ts`); not yet measured with a real model. The screening sheet's move to JSON, and Phases 3–4, not started.
**Inputs:** the 14 September prompt audit (`02-evaluation/prompt-audit/`), which found 15 defects in screening, 17 in classification, and 17 across synthesis and the research agenda.
**Extends:** ADR-003 (structured output is a breakable contract), ADR-004 (taxonomy is versioned data owned by the domain partner), ADR-010 (economic models never suppress a gap flag), ADR-015 (free public data only), ADR-016 (attributed leads stay separate from derived gaps), ADR-022 (three gap-cell states), ADR-024 (provider per stage is measured, not assumed).

## The problem

Each of the three LLM stages fuses two different kinds of judgment into the same prompt sentence: reading what an abstract says, and deciding what that reading means for the product. The screening prompt's clause "must report original data or be a systematic review" is simultaneously a factual test and a policy claim. As a factual test it is fine. As a policy claim it silently deletes every economic model and every trial registration, which are exactly the records the classifier is built to place. Nobody could see that, because the policy had no artifact. It lived in prose, inside a prompt, indistinguishable from the reading instructions around it.

The same fusion explains the rest of the audit. A taxonomy that contradicts itself on persistence versus switch-back empties the demo's core cell. A synthesis prompt that is handed the string "Empty, 0 studies found" asserts absence while a relevant study sits in the review tray. A schema that demands exactly three gaps makes invention the only valid output when the matrix holds one.

## Principle

Separate reading from policy. The model reads. A versioned artifact owned by the domain partner decides. Where a decision is machine-checkable, code executes the artifact; where it is definitional, the model applies it while reading. Either way the rule is visible, versioned, and hers.

This is the same principle already established for the taxonomy in ADR-004, applied to the judgments that never got an artifact.

## Screening

Screening becomes a calibrated voter, not a decider. It returns observations about a record and never a verdict on it.

**What the model returns per record.** Five closed enums, no free text.

| Field | Values |
|---|---|
| `record_type` | study, registration, notice, unclear |
| `human_subjects` | yes, no, unclear |
| `drug_role` | intervention, comparator, switched_from, switched_to, one_arm_of_many, class_only, absent, unclear |
| `evidence_type` | trial_randomized, trial_nonrandomized, cohort, claims, cross_sectional, case_series, case_report, pk_bioequivalence, review_systematic, review_narrative, economic_model, unclear |
| `results` | reported, planned_only, unclear |

Every field asks what the abstract says. None asks whether the record belongs in the map.

**Three consequences.**

`unclear` is the uncertainty channel. A numeric confidence is not needed at this stage and is not wanted: the classification audit found confidence clustering near 0.9 with no anchors, so the review threshold never fired. A closed enum with an explicit "I could not tell" value is something a model can hold consistent, and a number is not.

Free-text reasons disappear, and with them the audit's second critical finding. The 120-character cap was enforced by the schema across the whole batch, so one long reason sent twelve records to re-ask and then to quarantine. There is nothing left to overrun.

The contract extends to more than one voter without changing. Observations from one model today become observations from two models later; union logic reads fields, not verdicts, so adding a second voter is a scoring change rather than a contract change.

**What decides inclusion.** The screening sheet, described below. Not the model, and not a prompt sentence.

## The two sheets

Screening inclusion and classification placement are different questions and get different sheets, versioned independently so the ratified taxonomy is not reopened every time the screening rule churns. They share one form.

A sheet is an ordered table. Every row carries a stable id so a redline can reference it, a condition, an outcome, a rationale column where the domain partner argues, and a status of ratified, provisional, or open. First match wins. Every sheet ends with a named escape for "nothing here fits," and every sheet routes an unreadable field to review rather than to exclusion. "Route to review" means the existing `needs_review` mechanism, which already carries records to the tray; this design adds the `review_reason` the audit found missing, naming the field and the sheet row responsible.

One column deserves attention: **who enforces the row**. Some conditions are machine-checkable and code executes them. Others are definitions the model applies while reading. Both are the partner's; marking which is which keeps that visible instead of buried in an implementation.

Screening sheet, illustrative rows:

| id | when | then | enforced by | status |
|---|---|---|---|---|
| S-01 | record_type is notice | exclude | code | ratified |
| S-04 | evidence_type is review_narrative | exclude | code | provisional |
| S-07 | any field the rule reads is unclear | route to review | code | ratified |
| S-11 | a record names a drug class but never the molecule | observe as class_only | model | provisional |

Classification sheet, same form:

| id | when | then | enforced by | status |
|---|---|---|---|---|
| C-01 | randomized allocation anywhere, including open-label extensions | design RCT | code | ratified |
| C-04 | data source is claims or pharmacy benefit, even at a single time point | design CLM | code | provisional |
| C-06 | nothing in the ladder fits | nearest design, confidence capped low | code | provisional |
| C-12 | discontinuation reported in a switched population | outcome SWB, add PER only if overall persistence is also reported | model | open |

Both sheets follow the taxonomy's existing two-location pattern and its file format: machine-readable JSON in the monorepo next to `taxonomy_v1.json`, review sheet in `00-product/` alongside `taxonomy-v1-review-sheet.md`. The partner's workflow does not change. Sheet version and hash are recorded in run provenance, as the prompt hash already is.

## Classification

Classification gets a partial restructure, limited to one axis, and the reason matters. Screening had no policy artifact at all, so creating one is the whole fix. Classification's policy artifact already exists, is versioned, and is the partner's. Most of its failures are defects in that artifact rather than in the contract around it, so most of the contract stays as it is.

**What changes.** The design axis, and only the design axis, moves to the observation pattern. Precedence is the failure there: with no ordering, single-time-point claims data can land in either claims or cross-sectional, and one of those fabricates a payer gap. For code to apply an ordered ladder it needs the ladder's inputs, so the model returns five design observations rather than a design code:

| Field | Values |
|---|---|
| `randomized_allocation` | yes, no, unclear |
| `synthesises_published_studies` | yes, no, unclear |
| `results_modelled` | yes, no, unclear |
| `data_source` | claims_or_pbm, registry_or_ehr, trial_collected, survey, published_literature, unclear |
| `has_followup` | yes, no, unclear |

Code then walks the classification sheet's ladder over those fields. Precedence becomes free to change and retroactive to apply, which is the entire point: reordering the ladder re-derives every affected study without an API call.

**What does not change.** Outcome tagging, population thresholds, geography, and indication stay model-applied with sharpened definitions. Their failure was never that the model weighed things wrongly; it was that the definitions were silent about what "reports a result" means, about age thresholds, and about what makes a study multinational. Restructuring them would be motion without benefit, and those definitions are the most likely thing to move as expert interviews land.

**What needs the partner.** Three rows the audit surfaced and only she can settle: the persistence versus switch-back contradiction, the boundary text still marked "OPEN, pending review" while the JSON records it as ratified, and what counts as a study reporting a result for an outcome.

## Synthesis

**A map answers the same seven questions every time.** How many gaps it finds is whatever it finds, including none. The guarantee is on the questions, not the counts, which is how this coexists with removing the exactly-three requirement.

| # | The question a map always answers | Source |
|---|---|---|
| 1 | What was searched, where, when, how many came back | computed |
| 2 | What evidence exists and where it concentrates | the matrix |
| 3 | What is missing, and which kind of missing | computed |
| 4 | Which gaps are worth pursuing, and why | generated |
| 5 | What study would fill the top ones | generated |
| 6 | What was set aside, and for what reason | computed |
| 7 | What must be verified before citing | fixed copy |

Five of the seven never touch a model. That is what makes the negative claim defensible, which `00-product/vision.md` identifies as the thing the product rests on. Asked "how do you know nobody has studied this," a researcher answers from rows 1, 3, and 6 without appealing to anything a model said.

**The claim sentence is computed, not composed.** It is a pure function of the cell's counts, the parked total, the search scope, and the run date. This is the sentence read aloud in a screen-share and defended to a preceptor, so the model never gets to characterize the evidence. The gap kinds are likewise computed from counts: absolute means no primary studies; synthesis means primary studies exist but no review; partial means studies exist with named coverage facets missing; payer means the claims column is empty.

**The prose is generated and then verified.** Rows 4 and 5 are genuinely generative work where a mediocre draft costs a researcher an edit rather than creating a false claim. A validator rejects output that names a study, states absolute absence, proposes a dataset ADR-015 rules out, or contradicts a title parked for review. Its test cases are already written as the audit's eight adversarial scenarios. Standardizing what the prose must contain is deferred as its own design question, to be revisited once there is enough output to see patterns in.

**Row 6 becomes visible.** Records set aside are computed today and displayed nowhere, which is precisely the hole that let synthesis assert absence over a parked study. Under this design, what was set aside is a section of every map with a drill-down: click through from the matrix to every dropped record and the reason. EGM-11 already specifies that panel, with the acceptance criterion that "why is this cell empty" is answerable entirely from it. That criterion becomes achievable only now: today the sole available answer is a sentence a model wrote, where with observation fields the answer is which field disqualified the record and which sheet row acted on it.

## Division of labour

| Decision | Who | Changeable by |
|---|---|---|
| What an abstract says | model | prompt wording |
| Whether a record enters the map | screening sheet | domain partner, retroactive |
| Which design column a study lands in | classification ladder | domain partner, retroactive |
| Which outcome rows a study fills | model, per taxonomy definitions | domain partner, needs re-run |
| Whether a cell is a gap, and which kind | computed from counts | code |
| The wording of a gap claim | computed template | code |
| Why a gap matters, and what study fills it | model | prompt wording, validator-bounded |

The "retroactive" entries are the practical payoff. Observations persist per study, so changing a sheet re-derives every affected verdict without an API call. Rule tuning and the partner's labelling proceed independently rather than serially.

## Sequencing

The immediate objective is a run that completes at scale with real model calls. Demonstrating that the pipeline can retrieve, classify, and compute gaps end to end is a proof point of equal standing to the eval harness, and it is not yet achieved: the last real run quarantined all seven screening batches and included zero studies. Tuning is downstream of a green run.

**Phase 1, unblock a completed run.** Screening observations, which remove the free-text reason that quarantines batches. Synthesis gap count equal to candidate count, with the call skipped at zero. Salvage must validate rather than returning success on an unchecked object. These are the three defects standing between the pipeline and a run that both finishes and does not lie.

**Phase 2, the sheets.** Both sheets authored provisionally, executed by code, hashed into provenance, and sent to the partner for redline. Provisional rows are binding until she rules.

**Phase 3, the map surface.** The seven-question shape, the computed claim, the set-aside drill-down, and the candidate frame in the UI, which currently appears nowhere in the web app.

**Phase 4, measurement.** When the gold set lands, the only open question is whether observation fields are read accurately, which is a much narrower gate than the whole pipeline. Everything else in this design is deterministic and unit-testable today: sheet execution, the computed claim, the seven-question structure, the validator, and the drill-down.

## What this proves, and what it does not

The 28 synthetic adversarial records from the audit are a smoke gate. They prove the specific audited failures are dead. They say nothing about real-world recall and must not be quoted as though they do.

A completed run at scale proves the pipeline works. It does not prove the map is right. Those are different claims and the product must keep saying so: every gap ships as a candidate to verify before citing, until the eval says otherwise.

ADR-024 is unaffected. It governs which model and which prompt is better, and that is still settled on the gold set with the variance harness. Getting the pipeline to complete a run is not a tuning decision.

## Open for the domain partner

1. Persistence versus switch-back: the taxonomy contradicts itself, and the current reading empties the cell the demo is built on.
2. The boundary text marked "OPEN, pending review" that the JSON records as ratified.
3. What counts as a study reporting a result for an outcome, which currently lets "well tolerated" fill a safety cell.
4. Both sheets, in full, as a redline pass.
