// Step 2 — Screen (docs/01-architecture/agent-pipeline.md). Batched observations — what each
// abstract says, in closed enums — with inclusion decided in code by the screening sheet
// (screenSheet.ts, docs/01-architecture/prompt-contracts-v2.md). Built entirely on the finished reliability layer in ../llm/ —
// callStructured() owns validation, salvage, re-ask, retry-on-transient-failure, and
// quarantine; this module only shapes batches, renders the prompt, folds results back onto
// Study records, and — new — splits a batch in half and retries the halves when callStructured
// reports `requestTooLarge` (HTTP 413) rather than quarantining it on first sight (a live Groq
// free-tier run showed a taxonomy-bearing batch blow the provider's per-request token cap).

import type { ErrorClass, ScreenDecision, Study, Taxonomy } from "@egm/shared";
import {
  callStructured,
  maxTokensFor,
  screenBatchSchema,
  screenObservationItemSchema,
  withResultCache,
  type ModelClient,
  type ResultCache,
  type ScreenBatch,
} from "../llm/index.js";
import { loadPrompt } from "./promptLoader.js";
import { applyScreenSheet, SCREEN_SHEET_VERSION, type ScreenScope } from "./screenSheet.js";
import type { QuarantinedBatch } from "./types.js";
import {chunk, mapWithConcurrency, splitInHalf, renderStudiesInto } from "./util.js";

export interface ScreenStudiesParams {
  studies: Study[];
  /** The drug's synonym / biosimilar-family names, injected verbatim into the prompt. */
  synonyms: string[];
  /** Present for API symmetry with classify/synthesize; the v1 screen prompt does not need
   * taxonomy definitions (screening is about study eligibility, not outcome/design coding). */
  taxonomy: Taxonomy;
  client: ModelClient;
  batchSize?: number;
  concurrency?: number;
  /** Optional study-level result cache (see llm/resultCache.ts). Keyed on the batch's sorted
   * study ids (a batch call, not a per-study call, is what's cached here) alongside prompt_hash,
   * taxonomy_version, and model_id. */
  cache?: ResultCache;
  /** Called after EVERY batch completes — success, salvage, split-retry leaf, or quarantine —
   * with `done` (records processed so far, not batches) and `total` (studies.length). A split
   * batch (413 -> halves) only reports at its terminal leaves, so `done` still advances smoothly
   * up to `total` rather than jumping or double-counting. */
  onProgress?: (p: { done: number; total: number }) => void;
  /** The run's drug-role scope (ADR-027). Applied by the sheet after the model call. */
  scope?: ScreenScope;
}

export interface ScreenStudiesResult {
  /** All input studies, in the original order, with `screen` (and `needs_review` where
   * applicable) updated. Never drops a record. */
  studies: Study[];
  quarantined: QuarantinedBatch[];
  /** Identifies which version of prompts/screen.v3.md produced this run (see promptLoader.ts). */
  prompt_hash: string;
  /** Which screening sheet decided inclusion. Stands in for the sheet hash until Phase 2. */
  sheet_version: string;
  timing_ms: number;
  /** Total count of retried model calls (rate_limit/upstream_5xx/timeout) across every batch —
   * see callStructured.ts. For run provenance (runPipeline.ts's `timings.model_retries`). */
  retries: number;
}

const SYSTEM = "You are the Evidence Gap Mapper screening assistant. Output only JSON matching the requested schema — no prose, no markdown fences. Never include internal or system XML tags in your response.";

const EST_TOKENS_PER_RECORD = 90;
const MAX_TOKENS_CAP = 4096;

function estTokens(recordCount: number): number {
  return maxTokensFor({ records: recordCount, estTokensPerRecord: EST_TOKENS_PER_RECORD, cap: MAX_TOKENS_CAP });
}

function studyPayload(study: Study): { id: string; title: string; abstract: string; year?: number } {
  const payload: { id: string; title: string; abstract: string; year?: number } = {
    id: study.id,
    title: study.title,
    abstract: study.abstract ?? "",
  };
  if (study.year !== undefined) payload.year = study.year;
  return payload;
}

export async function screenStudies(params: ScreenStudiesParams): Promise<ScreenStudiesResult> {
  const { studies, synonyms, client, cache } = params;
  const batchSize = params.batchSize ?? 12;
  const concurrency = params.concurrency ?? 4;
  const start = Date.now();

  const template = loadPrompt("screen.v3.md", { synonyms: synonyms.join(", ") });
  const schema = screenBatchSchema();

  const byId = new Map<string, Study>(studies.map((s) => [s.id, { ...s }]));
  const quarantined: QuarantinedBatch[] = [];
  const retriesRef = { count: 0 };
  const doneRef = { count: 0 };
  const total = studies.length;
  const batches = chunk(studies, batchSize);

  await mapWithConcurrency(batches, concurrency, async (batch) => {
    await processBatch(batch, {
      client,
      schema,
      template,
      cache,
      scope: params.scope,
      taxonomyVersion: params.taxonomy.version,
      byId,
      quarantined,
      retriesRef,
      doneRef,
      total,
      ...(params.onProgress ? { onProgress: params.onProgress } : {}),
    });
  });

  return {
    studies: studies.map((s) => byId.get(s.id) as Study),
    quarantined,
    prompt_hash: template.prompt_hash,
    sheet_version: SCREEN_SHEET_VERSION,
    timing_ms: Date.now() - start,
    retries: retriesRef.count,
  };
}

type BatchOutcome =
  | { kind: "observations"; observations: ScreenBatch["observations"]; retries: number }
  | { kind: "quarantine"; class: ErrorClass; message: string; prompt_hash: string; requestTooLarge?: boolean; retries: number };

async function callAndDecide(
  client: ModelClient,
  schema: ReturnType<typeof screenBatchSchema>,
  user: string,
  maxTokens: number,
): Promise<BatchOutcome> {
  const result = await callStructured({
    client,
    schema,
    system: SYSTEM,
    user,
    maxTokens,
    // A per-record lookup, not a deliberation: hidden reasoning here adds cost and latency
    // without accuracy we can measure (egm-docs ADR-020). Reasoning models get "minimal".
    effort: "minimal",
    salvage: { arrayKey: "observations", item: screenObservationItemSchema },
  });

  if (!result.ok) {
    return {
      kind: "quarantine",
      class: result.class,
      message: result.message,
      prompt_hash: result.prompt_hash,
      ...(result.requestTooLarge ? { requestTooLarge: true } : {}),
      retries: result.retries,
    };
  }
  const observations = result.value.observations ?? [];
  return { kind: "observations", observations, retries: result.retries };
}

interface ProcessBatchCtx {
  client: ModelClient;
  schema: ReturnType<typeof screenBatchSchema>;
  template: ReturnType<typeof loadPrompt>;
  cache: ResultCache | undefined;
  scope: ScreenScope | undefined;
  taxonomyVersion: string;
  byId: Map<string, Study>;
  quarantined: QuarantinedBatch[];
  retriesRef: { count: number };
  doneRef: { count: number };
  total: number;
  onProgress?: (p: { done: number; total: number }) => void;
}

/** Advances `ctx.doneRef` by `n` records and reports it via `onProgress`, if set. Called once per
 * terminal (non-split) batch outcome — see processBatch. */
function advance(ctx: ProcessBatchCtx, n: number): void {
  ctx.doneRef.count += n;
  ctx.onProgress?.({ done: ctx.doneRef.count, total: ctx.total });
}

/** Runs one batch through callStructured (via the result cache, when configured) and folds the
 * outcome back onto `byId`. On `requestTooLarge`, splits the batch in half and recurses instead
 * of quarantining — down to a single record, which genuinely cannot be split further and is
 * quarantined with a message naming the record. */
async function processBatch(batch: Study[], ctx: ProcessBatchCtx): Promise<void> {
  const { client, schema, template, cache, taxonomyVersion, byId, quarantined, retriesRef } = ctx;
  const user = renderStudiesInto(template.text, JSON.stringify(batch.map(studyPayload)));
  const maxTokens = estTokens(batch.length);

  const compute = () => callAndDecide(client, schema, user, maxTokens);

  const outcome = cache
    ? await withResultCache(
        cache,
        {
          study_id: batch.map((s) => s.id).join("|"),
          prompt_hash: template.prompt_hash,
          taxonomy_version: taxonomyVersion,
          model_id: client.model,
        },
        compute,
      )
    : await compute();

  retriesRef.count += outcome.retries;

  if (outcome.kind === "quarantine" && outcome.requestTooLarge) {
    if (batch.length > 1) {
      const [left, right] = splitInHalf(batch);
      await processBatch(left, ctx);
      await processBatch(right, ctx);
      return;
    }
    // A single record is still too large — there is nothing left to split. Quarantine it with a
    // message that says so plainly (FM-7: name the failure, never guess).
    applyBatchResult(
      batch,
      byId,
      {
        kind: "quarantine",
        class: outcome.class,
        message: `Study ${batch[0]!.id} could not be screened: its prompt is too large for a single model call and cannot be split further (${outcome.message}).`,
        prompt_hash: outcome.prompt_hash,
        retries: outcome.retries,
      },
      quarantined,
      ctx.scope,
    );
    advance(ctx, batch.length);
    return;
  }

  applyBatchResult(batch, byId, outcome, quarantined, ctx.scope);
  advance(ctx, batch.length);
}

function applyBatchResult(
  batch: Study[],
  byId: Map<string, Study>,
  outcome: BatchOutcome,
  quarantined: QuarantinedBatch[],
  scope: ScreenScope | undefined,
): void {
  if (outcome.kind === "quarantine") {
    for (const study of batch) {
      const current = byId.get(study.id);
      if (current === undefined) continue;
      // Drop any prior `screen` rather than assigning `undefined` to it — exactOptionalPropertyTypes
      // forbids the latter for an optional property.
      const { screen: _drop, ...rest } = current;
      byId.set(study.id, { ...rest, needs_review: true, review_reason: `screen: batch quarantined (${outcome.class})` });
    }
    quarantined.push({
      stage: "screen",
      class: outcome.class,
      message: outcome.message,
      prompt_hash: outcome.prompt_hash,
      record_ids: batch.map((s) => s.id),
    });
    return;
  }

  const decided = new Set<string>();
  for (const item of outcome.observations) {
    const current = byId.get(item.id);
    if (current === undefined) continue; // observations for an id outside this batch/run: ignore
    if (decided.has(item.id)) continue; // a duplicated id: the first entry stands
    decided.add(item.id);
    const { id: _id, ...observations } = item;
    const verdict = applyScreenSheet(observations, scope);
    const screen: ScreenDecision = {
      include: verdict.outcome !== "exclude",
      reason: verdict.reason,
      rule: verdict.rule,
      observations,
    };
    byId.set(
      item.id,
      verdict.outcome === "review"
        ? { ...current, screen, needs_review: true, review_reason: verdict.reason }
        : { ...current, screen },
    );
  }

  // Any study in the batch the model did not return a decision for (a salvaged partial response
  // dropped a truncated trailing record) goes to needs_review rather than being silently left
  // with no screen decision and no flag.
  for (const study of batch) {
    if (decided.has(study.id)) continue;
    const current = byId.get(study.id);
    if (current === undefined) continue;
    if (current.screen !== undefined) continue;
    byId.set(study.id, { ...current, needs_review: true, review_reason: "screen: model returned no observations for this record" });
  }
}
