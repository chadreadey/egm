# Gold case: ustekinumab (v0 strawman)

Engineer-labeled on 2026-11-18, **pending pharmacist review**. 20 verified studies across Crohn's
disease, ulcerative colitis, psoriasis and psoriatic arthritis; 32 outcome x primary-design cells,
of which two are `confident_empty` (PRO x CLM and IMM x CLM, both structural: claims data cannot
hold patient-reported measures or antibody levels). The rest of the empty cells are `unknown` and
are left out of scoring.

| File | What it is |
|---|---|
| `gold.json` | The case in the repo's `GoldCase` schema; what `egm-eval` reads |
| `records.json` | Classifier input for `egm-eval classify-gold`: each gold study's title and identifiers. Abstracts are fetched from PubMed at run time; the three ECCO 2026 posters have no PubMed record, so their abstract text is pasted here from the Crossref metadata of their J Crohns Colitis supplement DOIs (`abstract_source` says where each came from) |
| `excluded.json` | Two planted exclusions: a letter to the editor and a duplicate poster of S08 |
| `convert_strawman.py` | Rebuilds the three files above from the standalone `gold_case_ustekinumab.json` |
| `runs/*.mapRun.json` | The standalone build's two **simulated** runs, re-expressed as MapRuns |

Reconciliation with `taxonomy/taxonomy_v1.json`: the strawman's 14 codes match the repo's 8 rows
and 6 columns exactly except one spelling (`SR` is `SLR` here). Free-text geography was mapped to
the facet enum, with the original kept in each study's notes.

## The two metrics, in plain English

- **Gap-claim precision** = true gaps / scored gap claims. Of the cells the tool says are empty
  and the labeler had an opinion on, what share really are empty? A cell the labeler marked
  `unknown` is not scored either way. This is the ship-gate number (ADR-011, target 0.95).
- **Design accuracy** = studies given the gold design / studies classified. Of the gold studies the
  classifier labeled, what share went in the right column?

## Results so far

| Run | Retrieval | Classifier | Design accuracy | Gap-claim precision |
|---|---|---|---|---|
| `baseline_naive` | SIMULATED (PubMed only, generic name) | title-keyword regex, not EGM's LLM | n/a | 2 of 5 (40%) |
| `expanded` | SIMULATED (+ registry, conference abstracts, brand names) | title-keyword regex, not EGM's LLM | n/a | 2 of 4 (50%) |
| `classify-gold` v1, 3 runs (2026-11-18, claude-sonnet-5) | oracle: every gold study handed in | EGM's real classifier, model picks the code | 20 of 20 in every run | **2 of 2 in every run**, no false gaps |
| `classify-gold` v2, 3 runs (2026-11-18, claude-sonnet-5) | oracle: every gold study handed in | EGM's real classifier + classification sheet | 20 of 20 in every run | **2 of 2 in every run**, no false gaps |

Read the live rows with their denominators. Two `confident_empty` cells is a thin ship-gate
denominator: the number says the classifier manufactured no false gap on this case, not that gap
precision is 0.95 in general. Outcome-tag recall was 100% in all six runs and precision 84-87%:
the model adds tags gold does not carry (IMM on the CT-P43 trial, COST on Obando, SAF on
STEP-CD). Extra tags can only over-fill cells, and neither `confident_empty` cell was filled
(over-claims: none), so they do not touch the gate.

**v2 is neutral on this case.** The v1 prompt already puts all four claims studies (S12-S15,
including the two IBM MarketScan "retrospective cohort" papers) in CLM, so the sheet never
overrules the model here. The scripted-model test in `packages/eval/src/classifyGold.test.ts`
shows the sheet *would* rescue a model that reads "cohort" as COH, but no live run of Sonnet 5 made
that error. The sheet earns its place on provenance (its hash in every run) and retroactive
re-derivation, not on a measured accuracy gain. The F2 conflation failure it targets is untested by
this gold case; a study that trips it on a live model would be needed to test it.

**What the first live run got wrong, and why the numbers moved.** The first live run (before the
gold corrections below) scored 2 of 5 (v1) and 2 of 4 (v2), with false gaps SWB x RCT, SWB x COH
and PRO x COH. All three were outcome-tag cells, not design cells, and none survived scrutiny:

- SWB x RCT: the gold rows for Feldman (SB17) and Blauvelt (ABP 654) carried SWB because they are
  switching trials. The taxonomy's SWB row needs discontinuation or reversion *after* a switch;
  neither abstract reports one. The tags were removed (notes on the rows say so). Pending
  pharmacist review.
- PRO x COH: the only PRO x COH study (Elms, ECCO poster) had no abstract text, so the classifier
  saw a title. With the Crossref abstract pasted in, every run tags PRO.
- SWB x COH: present in one v1 run and absent from the v2 run alongside it. A second pair of runs
  reversed it. Sampling noise, which is why the harness now runs each arm three times.

The repo scorer reproduces the standalone scorer's numbers exactly on the two simulated runs
(`packages/eval/src/score.titleMatch.test.ts`), which checks the port. Note what those two runs
measured: their "classifier" was a title-keyword regex written for the standalone build, so their
false gaps say nothing about EGM's real classifier.

## Reproduce the classifier before/after (from a laptop with keys)

```bash
pnpm eval:classify-gold
```

That runs the real classify stage on the 20 gold studies, prompt v1 (the model picks the design
code) and v2 (the model reports design observations; `taxonomy/classify-sheet_v1.json` picks the
code), **three times each** (eval-framework.md: LLM steps run 3x, report the range; `--repeat 1`
for a smoke run). Retrieval is held perfect, so any difference is classification alone. It needs
`.env` with the default provider's key (`ANTHROPIC_API_KEY` for `claude`) and `NCBI_EMAIL`, writes
every run and miss report to `runs/` (`classify-gold.<arm>.run<k>.*`) plus a per-arm
`classify-gold.<arm>.repeats.md` saying which false gaps appeared in every run and which only
sometimes, and appends every result to `eval/results.jsonl`. Add `--profile <id>` after `--` to
use another provider.

Read the per-arm repeats file before the single-run summaries: on the first live run of this case,
v1 and v2 differed by one false gap (SWB x COH), and a second run showed it was sampling noise, not
the prompt. A false gap marked `[title-only evidence]` rests on a record with no abstract text and
measures the input, not the classifier.
