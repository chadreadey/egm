# Reliability: the Structured-Output Contract

Origin story: M0 failed in front of the design partner with `Expected ',' or ']' ... position 3053` — token-cap truncation mid-array, worsened by an error message that blamed timeouts. Codified rules:

1. **Budget before you ask.** Every batched LLM call sizes max_tokens from (records x est. tokens/record) + 40% headroom, or shrinks the batch. Never hope.
2. **Instruct for graceful degradation.** Prompts state: complete valid JSON is mandatory; return fewer records rather than truncate.
3. **Validate everything.** JSON Schema on every response (see api-contracts). No `JSON.parse` without a validator behind it.
4. **Salvage before failing.** Truncated array → recover complete records (flat-object salvage from M0.1 generalized into `packages/shared/salvage.ts`), mark run `partial`, log the event.
5. **Re-ask once, quarantine after.** One retry with validator feedback; then `needs_review`, never silent drops, never run-fatal.
6. **Errors name their class.** parse_error / validation_error / rate_limit / upstream_5xx / timeout — surfaced distinctly in logs and (in plain words) in UI. Guessed causes in error copy are banned (FM-7).
7. **External calls: timeout 30s, 3 retries with jittered backoff on 429/5xx, circuit-break NCBI after 5 consecutive failures with UI notice.**

Definition of done for any pipeline PR includes: schema validation present, salvage path tested with a deliberately truncated fixture, error class mapped.
