# Tech Stack

| Layer | Choice | Rationale |
|---|---|---|
| Frontend | Vite + React + TS + Tailwind | Fast, boring, matches M0 componentization plan |
| Backend | Node (Fastify) + TS | One language across stack; SSE for step events; TS types shared with frontend via a `shared/` package |
| LLM | Anthropic API, Sonnet-class for screen/classify, temperature 0 | Cost/quality fit for batched classification; model id pinned per pipeline version |
| Retrieval | NCBI E-utilities, ClinicalTrials.gov v2, RxNorm | Canonical, free, reproducible |
| Store | SQLite (M1) → Postgres (M3) | Zero-ops until multi-user |
| Jobs | In-process queue (M1), BullMQ if needed (M3) | Don't buy infra before the problem exists |
| Eval | TS CLI (`egm eval`), results in JSONL | Same repo, same types as pipeline |
| MCP (M4) | Official TS MCP SDK | Thin adapter over the same service layer |
| Hosting | Fly.io or Railway single instance | Cheap, simple; demo uptime is the only SLO |

Repo: single monorepo `egm/` with `apps/web`, `apps/api`, `packages/shared`, `packages/pipeline`, `packages/eval`, `prompts/`, `taxonomy/`, `docs/` (this package moves in as `docs/`).
