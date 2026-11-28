# Evidence Gap Mapper

Give it a drug. It searches PubMed and ClinicalTrials.gov, screens and classifies what it finds
into an outcome × study-design matrix, and highlights the cells with no studies in them: the
research gaps.

**[Try the live demo](https://egm-production.up.railway.app/?run=94b73e48-3e86-408b-9887-e2a7d78a2e26)**
· opens a stored run on tamoxifen (563 studies classified).

[![The matrix for a tamoxifen run: outcomes down the side, study designs across the top, empty cells marked GAP](docs/assets/tamoxifen-run.png)](https://egm-production.up.railway.app/?run=94b73e48-3e86-408b-9887-e2a7d78a2e26)

## Why it exists

A health-economics researcher starting a project spends days on a literature review to answer
one question: what has nobody studied yet? The answer is an absence, and absences are easy to
get wrong. A tool that misses a published study reports a gap that is not there, which is worse
than no tool.

So the design rule is that no gap is ever asserted by a model. A gap is an empty cell, computed
from classified records, and every cell can be traced back to the exact searches, the screening
decision for each record and the reason given for it.

## How it works

| Stage | What happens | Who decides |
|---|---|---|
| Retrieve | Brand and generic names are expanded, then PubMed and ClinicalTrials.gov are queried. Every query string and hit count is stored. | Code |
| Screen | Each record is included or excluded, with a one-line reason. | LLM, closed set of answers |
| Classify | Each included study gets a design, outcomes, population and geography from a versioned taxonomy. | LLM, closed set of answers |
| Matrix | Studies are placed into cells; empty and partly covered cells are found. | Code |
| Synthesize | The gaps are written up as a short research agenda. | LLM, prose |

The taxonomy is a data file ([`taxonomy/taxonomy_v1.json`](taxonomy/taxonomy_v1.json)), and
prompts are versioned files in [`prompts/`](prompts/). Each stored run records which versions
it used, so old maps stay interpretable.

## Measured, not assumed

The repository carries its own evaluation harness ([`packages/eval`](packages/eval)) and the
results it produced. The numbers below are small samples and are reported with their counts.

**Search recall**, against the studies included by six published reviews
([full report](eval/search/results/live-code-2026-11-18-cap10000.md), live queries, 18 Nov 2026):

| Measure | Result |
|---|---|
| Of all included studies | 53% (68 of 128) |
| Of studies that have a PubMed or registry ID | 92% (68 of 74) |
| Of studies the query matches, kept after the retrieval cap | 100% (68 of 68) |
| Conference abstracts and HTA reports | 7% (4 of 60) |

The first row is the honest headline: almost half of what those reviews cite is grey literature
that no free database returns. That limit is stated in the app.

**Classification**, against one expert-labelled case of 20 studies, three runs per prompt version
([`eval/results.jsonl`](eval/results.jsonl)):

| Field | Result |
|---|---|
| Study design | 20 of 20 in every run |
| Outcomes (multi-label) | F1 0.91 to 0.93; no missed outcomes, 6 to 8 extra |
| Population | 16 of 20 |
| Geography | 16 to 18 of 20 |

One case is not enough to quote an error rate for the whole tool. The targets, and why a bare
percentage is misleading at this sample size, are in
[`docs/02-evaluation/eval-framework.md`](docs/02-evaluation/eval-framework.md).

## What is in here

- `apps/web`: React, TypeScript and Tailwind. A keyboard-navigable matrix with the evidence
  behind each cell.
- `apps/api`: Fastify and SQLite. Queues runs, streams stage progress, serves the built web app.
- `packages/pipeline`: retrieval, screening, classification and synthesis, with per-stage
  model routing.
- `packages/eval`: scoring against gold cases and the search-recall test.
- `packages/shared`: types and schemas shared by all of the above.
- `docs/`: product reasoning, architecture, and 32 recorded decisions in
  [`docs/05-process/decision-log.md`](docs/05-process/decision-log.md). Start at
  [`docs/README.md`](docs/README.md).

## Run it locally

Needs Node 22+ and pnpm 9.

```bash
pnpm install
cp .env.example .env   # add an Anthropic key; an NCBI key is optional
pnpm dev               # api on :3001, web on :5173
pnpm test
```

## Deploy

One Railway service: the API also serves the built web app, and SQLite lives on a volume.
`main` deploys only after CI passes. Topology, environment variables and rollback steps are in
[`docs/03-engineering/deployment.md`](docs/03-engineering/deployment.md).

## Limits

This tool helps prioritise future research. It does not replace clinical or regulatory
judgement, and its coverage is limited to what free public sources return. Treat every gap as a
candidate to verify before citing.
