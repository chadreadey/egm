// Step 3 — Classify (docs/01-architecture/agent-pipeline.md). Batched design/outcome/population/
// geography/indication assignment for studies already included at screening, built on the
// finished reliability layer in ../llm/. The classify prompt injects the full taxonomy block,
// which is what pushed a live Groq free-tier batch over the provider's per-request token cap
// (HTTP 413) — on `requestTooLarge` this module splits the batch in half and retries the
// halves rather than quarantining on first sight (see screen.ts for the same pattern).

import {
  applicableOutcomes,
  applyDesignSheet,
  DESIGN_OBSERVATION_VALUES,
  type Classification,
  type DesignObservations,
  type DesignSheet,
  type ErrorClass,
  type Study,
  type Taxonomy,
  type TaxonomySubject,
} from "@egm/shared";
import {
  callStructured,
  classifyBatchSchema,
  maxTokensFor,
  withResultCache,
  type ClassifyBatch,
  type ModelClient,
  type ResultCache,
} from "../llm/index.js";
import { loadPrompt } from "./promptLoader.js";
import { renderTaxonomyBlock } from "./taxonomyBlock.js";
import {chunk, mapWithConcurrency, splitInHalf, renderStudiesInto } from "./util.js";
import type { QuarantinedBatch } from "./types.js";

export interface ClassifyStudiesParams {
  studies: Study[];
  taxonomy: Taxonomy;
  /** The run's subject, for taxonomy-row applicability (ADR-012) — same subject used to build
   * the matrix later. */
  subject: TaxonomySubject;
  client: ModelClient;
  batchSize?: number;
  concurrency?: number;
  /** Records with `conf` below this route to needs_review (classification is still retained).
   * Default 0.6. */
  confidenceThreshold?: number;
  cache?: ResultCache;
  /** Called after EVERY batch completes — success, salvage, split-retry leaf, or quarantine —
   * with `done` (records processed so far, not batches) and `total` (the count of studies sent
   * for classification, i.e. `toClassify.length`). A split batch (413 -> halves) only reports at
   * its terminal leaves, so `done` still advances smoothly up to `total`. */
  onProgress?: (p: { done: number; total: number }) => void;
  /** The classification sheet (taxonomy/classify-sheet_v1.json, loaded and validated against
   * `taxonomy`). Present: prompt classify.v2 asks for design observations and the sheet derives
   * the design code. Absent: prompt classify.v1, the model picks the design code directly. */
  designSheet?: LoadedDesignSheet;
}

export interface LoadedDesignSheet {
  sheet: DesignSheet;
  /** sha256 of the sheet file, recorded in run provenance next to the prompt hash. */
  hash: string;
}

export interface ClassifyStudiesResult {
  studies: Study[];
  quarantined: QuarantinedBatch[];
  prompt_hash: string;
  /** Hash of the classification sheet that derived design codes; absent on a v1 run. */
  sheet_hash?: string;
  timing_ms: number;
  /** Total count of retried model calls across every batch — see callStructured.ts. For run
   * provenance (runPipeline.ts's `timings.model_retries`). */
  retries: number;
}

const SYSTEM = "You are the Evidence Gap Mapper classification assistant. Output only JSON matching the requested schema — no prose, no markdown fences. Never include internal or system XML tags in your response.";

const EST_TOKENS_PER_RECORD = 140;
/** classify.v2 adds the design words (up to 15) and five enum observations per record. */
const EST_TOKENS_PER_RECORD_V2 = 220;
const MAX_TOKENS_CAP = 4096;

function estTokens(recordCount: number, v2: boolean): number {
  return maxTokensFor({ records: recordCount, estTokensPerRecord: v2 ? EST_TOKENS_PER_RECORD_V2 : EST_TOKENS_PER_RECORD, cap: MAX_TOKENS_CAP });
}

function studyPayload(study: Study): { id: string; title: string; abstract: string } {
  return { id: study.id, title: study.title, abstract: study.abstract ?? "" };
}

/** Only studies included at screening and not yet classified are sent to the model. */
function needsClassification(study: Study): boolean {
  return study.screen?.include === true && study.classification === undefined;
}

type BatchOutcome =
  | { kind: "classifications"; classifications: ClassifyBatch["classifications"]; retries: number }
  | { kind: "quarantine"; class: ErrorClass; message: string; prompt_hash: string; requestTooLarge?: boolean; retries: number };

export async function classifyStudies(params: ClassifyStudiesParams): Promise<ClassifyStudiesResult> {
  const { studies, taxonomy, subject, client, cache } = params;
  const batchSize = params.batchSize ?? 12;
  const concurrency = params.concurrency ?? 4;
  const confidenceThreshold = params.confidenceThreshold ?? 0.6;
  const start = Date.now();

  const taxonomyBlock = renderTaxonomyBlock(taxonomy, subject);
  const designSheet = params.designSheet;
  const template = loadPrompt(designSheet ? "classify.v2.md" : "classify.v1.md", { taxonomy_block: taxonomyBlock });
  const schema = classifyBatchSchema(taxonomy, { designObservations: designSheet !== undefined });
  const applicableCodes = new Set(applicableOutcomes(taxonomy, subject).map((o) => o.code));

  const byId = new Map<string, Study>(studies.map((s) => [s.id, { ...s }]));
  const quarantined: QuarantinedBatch[] = [];
  const retriesRef = { count: 0 };
  const doneRef = { count: 0 };
  const toClassify = studies.filter(needsClassification);
  const total = toClassify.length;
  const batches = chunk(toClassify, batchSize);

  await mapWithConcurrency(batches, concurrency, async (batch) => {
    await processBatch(batch, {
      client,
      schema,
      template,
      cache,
      taxonomy,
      applicableCodes,
      confidenceThreshold,
      byId,
      quarantined,
      retriesRef,
      doneRef,
      total,
      ...(designSheet ? { designSheet: designSheet.sheet } : {}),
      ...(params.onProgress ? { onProgress: params.onProgress } : {}),
    });
  });

  return {
    studies: studies.map((s) => byId.get(s.id) as Study),
    quarantined,
    prompt_hash: template.prompt_hash,
    ...(designSheet ? { sheet_hash: designSheet.hash } : {}),
    timing_ms: Date.now() - start,
    retries: retriesRef.count,
  };
}

async function callAndDecide(
  client: ModelClient,
  schema: ReturnType<typeof classifyBatchSchema>,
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
    salvage: { arrayKey: "classifications", item: schema.shape.classifications.element },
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
  const classifications = result.value.classifications ?? [];
  return { kind: "classifications", classifications, retries: result.retries };
}

interface ProcessBatchCtx {
  client: ModelClient;
  schema: ReturnType<typeof classifyBatchSchema>;
  template: ReturnType<typeof loadPrompt>;
  cache: ResultCache | undefined;
  taxonomy: Taxonomy;
  applicableCodes: ReadonlySet<string>;
  confidenceThreshold: number;
  byId: Map<string, Study>;
  quarantined: QuarantinedBatch[];
  retriesRef: { count: number };
  doneRef: { count: number };
  total: number;
  designSheet?: DesignSheet;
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
  const { client, schema, template, cache, taxonomy, applicableCodes, confidenceThreshold, byId, quarantined, retriesRef } = ctx;
  const user = renderStudiesInto(template.text, JSON.stringify(batch.map(studyPayload)));
  const maxTokens = estTokens(batch.length, ctx.designSheet !== undefined);

  const compute = () => callAndDecide(client, schema, user, maxTokens);

  const outcome = cache
    ? await withResultCache(
        cache,
        {
          study_id: batch.map((s) => s.id).join("|"),
          prompt_hash: template.prompt_hash,
          taxonomy_version: taxonomy.version,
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
    applyBatchResult(
      batch,
      byId,
      {
        kind: "quarantine",
        class: outcome.class,
        message: `Study ${batch[0]!.id} could not be classified: its prompt (including the taxonomy block) is too large for a single model call and cannot be split further (${outcome.message}).`,
        prompt_hash: outcome.prompt_hash,
        retries: outcome.retries,
      },
      quarantined,
      taxonomy,
      applicableCodes,
      confidenceThreshold,
      ctx.designSheet,
    );
    advance(ctx, batch.length);
    return;
  }

  applyBatchResult(batch, byId, outcome, quarantined, taxonomy, applicableCodes, confidenceThreshold, ctx.designSheet);
  advance(ctx, batch.length);
}

function applyBatchResult(
  batch: Study[],
  byId: Map<string, Study>,
  outcome: BatchOutcome,
  quarantined: QuarantinedBatch[],
  taxonomy: Taxonomy,
  applicableCodes: ReadonlySet<string>,
  confidenceThreshold: number,
  designSheet?: DesignSheet,
): void {
  if (outcome.kind === "quarantine") {
    for (const study of batch) {
      const current = byId.get(study.id);
      if (current === undefined) continue;
      const { classification: _drop, ...rest } = current;
      byId.set(study.id, { ...rest, needs_review: true });
    }
    quarantined.push({
      stage: "classify",
      class: outcome.class,
      message: outcome.message,
      prompt_hash: outcome.prompt_hash,
      record_ids: batch.map((s) => s.id),
    });
    return;
  }

  const decided = new Set<string>();
  const designCodes = new Set(taxonomy.designs.map((d) => d.code));
  const outcomeCodes = new Set(taxonomy.outcomes.map((o) => o.code));

  for (const item of outcome.classifications) {
    const current = byId.get(item.id);
    if (current === undefined) continue; // record outside this batch/run: ignore

    // A salvaged partial response bypasses zod entirely, so re-check basic shape defensively
    // before trusting it as a Classification (a full success is already schema-valid).
    if (typeof item.d !== "string" || !designCodes.has(item.d)) continue;
    if (!Array.isArray(item.o) || item.o.length === 0 || !item.o.every((o) => outcomeCodes.has(o))) continue;
    if (item.pop === undefined || item.geo === undefined || typeof item.ind !== "string") continue;

    let designFields: Pick<Classification, "design"> & Partial<Classification> = { design: item.d };
    if (designSheet !== undefined) {
      // A salvaged record bypasses zod, so check the observation keys the sheet reads before
      // trusting them; a record without them cannot be routed and falls to needs_review below.
      const observations = observationsOf(item);
      if (observations === undefined) continue;
      const verdict = applyDesignSheet(designSheet, observations, item.d);
      designFields = {
        design: verdict.design,
        design_fit: verdict.fit,
        design_rule: verdict.rule,
        design_observations: observations,
        design_model: item.d,
        ...(typeof item.dv === "string" && item.dv.trim() !== "" ? { design_verbatim: item.dv.trim() } : {}),
      };
    }

    decided.add(item.id);

    const classification: Classification = {
      ...designFields,
      outcomes: item.o,
      population: item.pop,
      geography: item.geo,
      indication: item.ind,
      ...(item.conf !== undefined ? { confidence: item.conf } : {}),
    };

    const inapplicable = item.o.some((code) => !applicableCodes.has(code));
    const lowConfidence = item.conf !== undefined && item.conf < confidenceThreshold;

    byId.set(item.id, {
      ...current,
      classification,
      needs_review: current.needs_review === true || inapplicable || lowConfidence,
    });
  }

  // Any study in the batch the model did not return a classification for (salvage dropped a
  // truncated trailing record, or its shape failed the defensive re-check above) goes to
  // needs_review with no classification, rather than being silently left unclassified.
  for (const study of batch) {
    if (decided.has(study.id)) continue;
    const current = byId.get(study.id);
    if (current === undefined) continue;
    if (current.classification !== undefined) continue;
    byId.set(study.id, { ...current, needs_review: true });
  }
}

/** Maps the v2 compact keys to `DesignObservations`, or undefined when any is missing or invalid. */
function observationsOf(item: ClassifyBatch["classifications"][number]): DesignObservations | undefined {
  const raw: Record<keyof DesignObservations, unknown> = {
    randomized_allocation: item.rand,
    synthesises_published_studies: item.syn,
    results_modelled: item.mod,
    data_source: item.src,
    has_followup: item.fu,
  };
  for (const [field, value] of Object.entries(raw) as Array<[keyof DesignObservations, unknown]>) {
    if (typeof value !== "string" || !(DESIGN_OBSERVATION_VALUES[field] as readonly string[]).includes(value)) return undefined;
  }
  return raw as DesignObservations;
}
