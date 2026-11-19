# classify-gold ustekinumab-v0, prompt v2 run 3 of 3 (oracle retrieval, LIVE model)
model claude-sonnet-5; prompt c28d746bc071; sheet 6be3fe9d079a
Design accuracy: 20 of 20 classified gold studies got the gold design (100%)
Gap-claim precision: 2 of 2 scored "this cell is empty" claims were truly empty (100%)
False gaps: none
Outcome tags: precision 84%, recall 100%
Wrong design: none

# Evidence Gap Mapper — evaluation report

**Case:** ustekinumab-v0  
**Pipeline:** unknown  **Model:** claude-sonnet-5  **Taxonomy:** v1  **Scored:** 2026-11-18T22:08:30.417Z

## Summary
- Retrieval recall (must-find studies): 10 / 10 (100.0%)
- Retrieval recall (bonus studies, informational only): 10 / 10 (100.0%)
- Screening over-exclusion rate: 0 / 20 (0.0%)
- Design classification accuracy: 20 / 20 (100.0%)
- Outcome (multi-label) F1: precision 83.7%, recall 100.0%, F1 91.1%
- **Gap-claim precision (the ship gate — target >= 0.95, always read with its raw counts)**: 2 / 2 (100.0%)
- Partial-coverage claim precision: 8 / 10 (80.0%)
- Dangerous direction — true-partial cells the pipeline reported as fully covered: 1 / 9 (11.1%)

## Missed studies (5 of 20)

Every study gold expected on the map, and where the pipeline lost it. Studies scored "OK" are omitted here.

### Misclassified (5)
- **Papp KA et al. BioDrugs 2024 (CT-P43 vs originator ustekinumab, phase 3)** (PMID 37991693, DOI 10.1007/s40259-023-00630-5, NCT04673786) **[must-find]** — Misclassified
  Expected: design RCT, outcomes [EFF, SAF], population adult, geography multinational, indication "plaque psoriasis".
  Pipeline said: design RCT, outcomes [EFF, SAF, IMM], population adult, geography multinational, indication "plaque psoriasis".
- **Elms C et al. ECCO 2026 poster P0974** — Misclassified
  Expected: design COH, outcomes [EFF, PRO], population unclear, geography non-US, indication "Crohn's disease".
  Pipeline said: design COH, outcomes [EFF, PRO, PER], population adult, geography non-US, indication "Crohn's disease".
- **Cripps S, Sanford J, Azzu H. ECCO 2026 poster P0646** — Misclassified
  Expected: design COH, outcomes [SWB], population unclear, geography non-US, indication "IBD".
  Pipeline said: design COH, outcomes [EFF, SAF, SWB, PER], population adult, geography non-US, indication "inflammatory bowel disease".
- **Obando C et al. Adv Ther 2020** (PMID 32193810, DOI 10.1007/s12325-020-01276-3) **[must-find]** — Misclassified
  Expected: design CLM, outcomes [PER, HCRU], population adult, geography US, indication "Crohn's disease".
  Pipeline said: design CLM, outcomes [PER, SWB, HCRU, COST], population adult, geography US, indication "Crohn's disease".
- **STEP-CD study, Eur J Pediatr 2024** (PMID 38700692, DOI 10.1007/s00431-024-05588-2) **[must-find]** — Misclassified
  Expected: design COH, outcomes [EFF], population pediatric, geography multinational, indication "Crohn's disease".
  Pipeline said: design COH, outcomes [EFF, SAF], population pediatric, geography multinational, indication "Crohn's disease".

## False gaps (0)
The pipeline reported these cells as empty; gold has a study sitting in them. This is the reputational failure mode.

None.

## Over-claims (0)
Gold is confident these cells are empty; the pipeline filled them anyway. Check the listed studies for a misclassification.

None.
