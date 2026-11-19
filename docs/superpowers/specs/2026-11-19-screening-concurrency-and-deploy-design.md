# Screening concurrency and deploy path — design

Date: 2026-11-19 · Status: approved in conversation, implementing · Related: ADR-024 (per-stage
routing), ADR-026/ADR-031 (retrieval cap), EGM-38 (adaptive stop, not pursued here)

## Intent

ADR-031 raised the retrieval cap to the E-utilities ceiling, so a heavily published biologic now
screens on the order of 18,000 records instead of 1,200. Screening is the only stage that reads
every candidate, and it runs four model calls at a time. The product needs live-demo speed:
minutes, not an hour. Separately, production has not deployed since 2026-10-26 because the
Actions deploy job's Railway token is invalid, and the repo is now connected to Railway directly.

## Goals, non-goals, anti-goals

- Goal: a big run's screening finishes in minutes with the same records included.
- Goal: pushes to `main` that pass CI reach production again, with one deploy trigger, not two.
- Non-goal: changing which records are included or the screening prompt.
- Anti-goal: any speed-up that drops records before a model has read them (see Approaches).

## What was measured

- The Anthropic key's limits, read from the rate-limit response headers: 10,000 requests/min,
  10M input tokens/min, 2M output tokens/min. A screening call is ~12 records × ~400 tokens, so an
  18,000-record run is ~1,500 calls and ~7.5M input tokens: inside one minute's budget.
- Where gold studies sit in each query's relevance order (search gold set, cap 10,000 run):
  deepest gold hits at rank 8,265 of 10,452 (infliximab, effectiveness), 5,288 of 7,505
  (adalimumab), 2,983 of 5,231 (etanercept), with gaps of thousands of records between hits.

## Approaches

1. **Raise screening concurrency** (chosen). Claude profiles' default `concurrency` 4 → 32; batch
   size stays 12; `EGM_CONCURRENCY` remains the override. Expected: ~1,500 calls at ~8 s each,
   32 in flight → about 6 minutes for the largest gold-set drug, versus about an hour. Rate-limit
   errors are already retried with backoff and the provider's retry-after. No effect on inclusion.
2. **Adaptive early stop by screening yield** (EGM-38). Rejected on the measurement above: gold
   studies are spread across the whole ranked list, so any stop aggressive enough to save time
   would cut real studies. Relevance order from PubMed is too weak on broad effectiveness queries
   for yield to be a stopping signal.
3. **Route screening to a cheaper model** (Haiku via `EGM_PROFILE_SCREEN`, or a decision model as a
   confident-exclude first pass). Deferred: it needs the over-exclusion rate measured on the
   ustekinumab gold case first. Independent of (1) and can follow it.

## Deploy path

Railway's GitHub integration is now connected to the repo. Keeping the Actions `deploy` job as
well would give two triggers. Decision: Railway's integration is the single deploy path, gated by
its "Wait for CI" setting (which waits for the repo's GitHub check suites, i.e. `ci.yml`).
`.github/workflows/deploy.yml` is removed; `ci.yml` is unchanged. The one manual step is turning
"Wait for CI" on in the service's Settings → Source. The deployment doc and README say so.

## Verification

- Unit: provider throughput defaults updated where asserted.
- Live: one full run at the new default on a mid-sized drug, timing recorded in the PR.

## Left to the builder

Nothing material. ADR-032 records both decisions.
