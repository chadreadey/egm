# System Architecture Overview

## Components

```
┌─────────────┐   ┌──────────────────────────────────────────┐   ┌──────────────┐
│  Frontend    │   │  Agent Pipeline (server-side, M1+)        │   │  Sources      │
│  React SPA   │──►│  1 Retrieve  → PubMed + ClinicalTrials    │──►│  NCBI E-utils │
│  gap matrix  │   │  2 Screen    → inclusion/exclusion (LLM)  │   │  CTG API v2   │
│  drawer,     │◄──│  3 Classify  → outcome x design (LLM)     │   │  (web search  │
│  gap cards   │   │  4 Synthesize→ gap narratives (LLM)       │   │   fallback)   │
└─────────────┘   └───────────────┬──────────────────────────┘   └──────────────┘
                                   │
                          ┌────────▼────────┐        ┌────────────────┐
                          │ Store: maps,     │        │ Eval harness    │
                          │ taxonomy vN,     │◄──────►│ gold sets,      │
                          │ run provenance   │        │ scoring CLI     │
                          └─────────────────┘        └────────────────┘
```

M4 adds an MCP server exposing the same pipeline as tools (`map_evidence`, `get_map`, `list_gaps`) so the product works inside Claude/Cowork.

## Key architectural positions

1. **Pipeline runs server-side from M1.** The M0 artifact calls the model from the client; a real product needs key security, caching, retries, and run provenance, all of which live behind an API. Frontend becomes a pure consumer of a `MapRun` object.
2. **Deterministic where possible, LLM where necessary.** Retrieval is deterministic API calls with logged query strings (reproducibility is a credibility feature — "here is the exact search" survives reviewer scrutiny). Screening and classification are LLM steps because they require judgment. Matrix assembly and gap detection are pure functions over classified records. Only gap *narration* is generative prose.
3. **Every run is provenance-complete.** Store queries issued, raw hit counts, screening decisions with one-line reasons, and classifications. The "why is this cell empty" question must always have an auditable answer.
4. **Taxonomy is data** (`taxonomy_v1.json`), referenced by version in every stored map, so Rosalie can revise rows/columns without code changes and old maps remain interpretable.

## Request lifecycle (M1)

`POST /api/runs {drug, context?}` (a run covers all of the drug's indications — ADR-013) → job queued → SSE/poll for step status (mirrors the 4-step tracker already in the M0 UI) → `MapRun` persisted → frontend renders matrix from `run.studies` + `taxonomy_vN`. Target p50 end-to-end: under 90 seconds.
