# API Contracts & Schemas

## HTTP API (M1)

- `POST /api/runs` body `{subjects: string[]} | {drug: string}`, plus `context?` (≤200 chars) and `analyst_note?` → `202 {run_id}`. No `indication` field — a run covers all indications (ADR-013); `subjects[]` per ADR-016. `503 {error:{class:"config"}}` when the server has no model key.
- Access (security-privacy.md): public visitors may read featured runs and runs their browser started; everything else below needs workbench access. Unreadable runs answer the same `404` as missing ones.
- `GET /api/runs` → run summaries, workbench only (`401 {error:{message:"unauthorized"}}` otherwise)
- `GET /api/featured` → summaries of the public example runs (`EGM_FEATURED_RUNS`)
- `GET /api/session` → `{workbench: boolean, login: boolean}`
- Public `POST /api/runs` ignores `provider`, counts against the daily caps (`429 {error:{class:"rate_limit"}}`), and sets the `egm_runs` cookie
- `GET /api/runs/:id` → `MapRun` (status: queued|retrieving|screening|classifying|synthesizing|done|partial|failed; `partial` = at least one batch salvaged or quarantined, see `quarantined_batches`)
- `GET /api/runs/:id/events` → SSE step events for the pipeline tracker
- `POST /api/runs/:id/feedback` body `{cell?, study_ref?, type: "missed_study"|"misclassified"|"other", note}` — the FM-1 detection affordance
- M3 adds: `GET /api/maps` (library), `POST /api/maps/:id/share`, `GET /share/:token` (read-only, no auth)

## LLM response schemas (JSON Schema, enforced)

All LLM structured outputs validate against zod schemas in `packages/pipeline/src/llm/schemas.ts`, parameterized by the loaded taxonomy. Screen batch: `{observations:[{id, record_type, human_subjects, drug_role, evidence_type, results}]}` — closed enums, each accepting `unclear`, no verdict and no free text; inclusion is decided in code by the screening sheet (`stages/screenSheet.ts`, see `01-architecture/prompt-contracts-v2.md`). Classify batch: `{classifications:[{id, d, o[], conf?, pop, geo, ind}]}` (population / geography / indication per ADR-009, ADR-013) — `d` must be a member of taxonomy designs, `o[]` non-empty subset of taxonomy outcomes; enum membership checked against the *loaded taxonomy version*, not hardcoded lists. Synthesize: `{gaps:[{q, why, d}]}` length exactly equal to the number of ranked candidate cells (at most 3); the call is skipped when there are none. Salvaged partials on `max_tokens` keep only the contiguous prefix of items that pass the per-item schema.

Validation failure path (uniform): re-ask once with the validator error appended → still invalid → quarantine batch to `needs_review`, continue run, surface count in UI. A run never hard-fails on one bad batch.

## Provenance guarantees

`MapRun` always contains: executed query strings + hit counts per source, every screening decision + reason, prompt hashes, taxonomy version, model id, timings per step. Contract test: a stored run must be re-renderable with zero external calls.

## MCP tool surface (M4, draft)

- `map_evidence(drug, indication, context?) → run_id` (long-running; returns progress)
- `get_map(run_id) → matrix + gaps + provenance summary`
- `list_maps(query?) → saved runs`
Same service layer as HTTP — MCP is an adapter, never a second implementation.
