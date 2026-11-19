// Run lifecycle orchestrator (EGM-3, EGM-12). Wires the finished retrieval / synonyms / llm /
// stages units into one `MapRun`, per docs/01-architecture/overview.md "Request lifecycle (M1)"
// and the provenance contract in docs/03-engineering/api-contracts.md.
//
// M1 scope decisions (see the ticket for the full rationale):
//   - A run covers ALL indications of the drug (ADR-013) — retrieval never filters by
//     indication, and the classify subject carries no indication facet.
//   - The taxonomy-applicability subject is resolved per run from the drug's names
//     (synonyms/modality.ts, ADR-028) and recorded on the run as `taxonomy_subject`, so every
//     renderer rebuilds the matrix with the subject it was built with (`subjectForRun`). M1 runs
//     one subject; with several, the first decides and its `basis` says so.
//   - A run may be scoped to drug roles (ADR-027); screening-sheet row S-08 enforces it.
//   - Query generation is deterministic (no LLM query generation in M1): one boolean OR clause
//     of drug synonyms, ANDed against fixed-size groups of taxonomy outcome labels.

import { randomUUID } from "node:crypto";
import type {
  ErrorClass,
  ExecutedQuery,
  MapRun,
  MapRunInput,
  Matrix,
  RunStatus,
  RunSubject,
  Study,
  Taxonomy,
  TaxonomyOutcome,
} from "@egm/shared";
import { applicableOutcomes, buildMatrix, summarizeRetrieval, toTaxonomySubject, type TaxonomySubject } from "@egm/shared";
import { isRetrievalError, retrieve, type CtgovConfig, type HttpClient, type PubmedConfig, type RateLimiter, type RetrievalCache, type RetrievalQuery } from "../retrieval/index.js";
import { expandDrug, resolveSubject, toPubMedClause, type BiosimilarFixture, type RxNormOptions } from "../synonyms/index.js";
import type { ModelClient, ResultCache, ThroughputHints } from "../llm/index.js";
import { classifyStudies, mineResearchAgenda, screenStudies, synthesize, type LoadedDesignSheet } from "../stages/index.js";
import type { QuarantinedBatch } from "../stages/types.js";

// Pinned into every MapRun and every eval result (eval-framework.md). Bump on any change
// to prompts/, stage logic, or query generation — the trend line in results.jsonl keys on it.
import pipelinePkg from "../../package.json" with { type: "json" };
export const PIPELINE_VERSION: string = `${pipelinePkg.version}`;

export type PipelineStepName = "retrieve" | "screen" | "classify" | "matrix" | "synthesize" | "research_agenda"
  | "pipeline" /* whole-run terminal event, e.g. an orchestrator crash */;

export interface PipelineEvent {
  /** Present on a whole-run "failed" event. */
  message?: string;
  step: PipelineStepName;
  /** "progress" is an interim event — zero or more per step, always between its "started" and
   * "done"/"failed" — carrying `counts: { done, total }` so a stale "running" state can be
   * rendered as an actual progress bar rather than a spinner (see apps/web's RunProgress). */
  status: "started" | "done" | "failed" | "progress";
  counts?: Record<string, number>;
  ms?: number;
}

export type OnPipelineEvent = (event: PipelineEvent) => void;

/** The stages that call a model. Retrieval and the matrix are deterministic — no model, nothing
 * to route. */
export type ModelStage = "screen" | "classify" | "synthesize" | "research_agenda";

/** One stage's model, when it differs from the run's. */
export interface StageModel {
  client: ModelClient;
  /** Provenance label (profile-prefixed for compat endpoints — see provider.ts). */
  modelId: string;
  /** Pacing hints for THIS model, since batch size and concurrency belong to the profile that
   * resolved it, not to the run. */
  throughput?: ThroughputHints;
}

export interface RunPipelineDeps {
  http: HttpClient;
  cache: RetrievalCache;
  modelClient: ModelClient;
  /** Provenance label (profile-prefixed on hosted open models). Falls back to the request model string. */
  modelId?: string;
  /** Study-level LLM result cache (ADR-018). Optional — omit to always call the model. */
  resultCache?: ResultCache;
  taxonomy: Taxonomy;
  fixture: BiosimilarFixture;
  /** RxNorm lookup options. Omit entirely to skip the RxNorm network hop (fixture-only
   * synonym expansion) — this is what tests do. */
  rxnorm?: RxNormOptions;
  pubmedConfig: PubmedConfig;
  ctgovConfig?: CtgovConfig;
  rateLimiters?: Partial<Record<RetrievalQuery["source"], RateLimiter>>;
  /** Per-query retrieval ceiling (EGM-37, ADR-026). Omit for retrieval's DEFAULT_RETRIEVAL_CAP.
   * Recorded on every ExecutedQuery, so the run states the ceiling it ran under. */
  retrievalCap?: number;
  now?: () => number;
  idGen?: () => string;
  /** This run's provider profile pacing (see provider.ts's `ThroughputHints` /
   * `createProfileClient`) — batch size and concurrency for every batched LLM stage call, and
   * (for provenance only; the actual pacing is applied to `modelClient` itself, e.g. via
   * `withTokenBucketPacing` — see apps/api/src/deps.ts) the tokens-per-minute budget it ran
   * under. Omit to keep each stage's own built-in default (12/4). */
  throughput?: ThroughputHints;
  /** Per-stage model overrides. Screening is a per-record lookup over the whole corpus and is
   * where cost lives once retrieval is exhaustive, so it is the stage worth routing to a cheaper
   * model; synthesis is prose a researcher defends out loud and is worth the expensive one.
   * Anything absent falls back to `modelClient` / `modelId` / `throughput`, so a run with no
   * overrides behaves exactly as before. Whether a cheaper model reads the observation fields as
   * well is measured, never assumed (ADR-024). */
  stageModels?: Partial<Record<ModelStage, StageModel>>;
  /** Classification sheet (taxonomy/classify-sheet_v1.json). Present: classify.v2, design codes
   * derived from observations. Absent: classify.v1. See stages/designSheetFile.ts. */
  designSheet?: LoadedDesignSheet;
}

const NOOP_EVENT: OnPipelineEvent = () => {};

/** How many taxonomy outcome labels are ORed together per PubMed query. 8 v1 outcomes / 2 = 4
 * queries — inside the 3-5 query band the ticket asks for, deterministic, no LLM involved. */
const OUTCOME_GROUP_SIZE = 2;

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function dedupeCaseInsensitive(values: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const v of values) {
    const trimmed = v.trim();
    if (trimmed === "") continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) seen.set(key, trimmed);
  }
  return [...seen.values()];
}

/** A row's PubMed clause (ADR-029): its authored `search_terms`, or — for a row nobody has
 * authored terms for yet — its label as a quoted phrase, which is what every row used before. */
export function outcomeSearchClause(outcome: TaxonomyOutcome): string {
  return outcome.search_terms !== undefined ? `(${outcome.search_terms})` : `"${outcome.label}"`;
}

/** Builds this subject's deterministic PubMed queries (base clause AND outcome-clause group)
 * plus one ClinicalTrials.gov query (base clause alone). Only rows that apply to the subject are
 * searched: a suppressed row has no cell to fill, so its records would only cost screening. */
export function buildQueriesForSubject(clause: string, taxonomy: Taxonomy, subject: TaxonomySubject): RetrievalQuery[] {
  const groups = chunkArray(applicableOutcomes(taxonomy, subject).map(outcomeSearchClause), OUTCOME_GROUP_SIZE);
  const pubmed: RetrievalQuery[] = groups.map((clauses) => ({
    source: "pubmed" as const,
    query_string: `${clause} AND (${clauses.join(" OR ")})`,
  }));
  const ctgov: RetrievalQuery = { source: "clinicaltrials.gov" as const, query_string: clause };
  return [...pubmed, ctgov];
}

function nowIso(now: () => number): string {
  return new Date(now()).toISOString();
}

function emptyMapRun(id: string, input: MapRunInput, createdAt: string, taxonomyVersion: string, modelId: string): MapRun {
  return {
    id,
    created_at: createdAt,
    input,
    taxonomy_version: taxonomyVersion,
    model_id: modelId,
    pipeline_version: PIPELINE_VERSION,
    prompt_hashes: {},
    queries: [],
    candidates_count: 0,
    included_count: 0,
    studies: [],
    gaps: [],
    research_agenda: [],
    status: "queued",
    timings: {},
  };
}

/**
 * Runs the full M1 pipeline (retrieve -> screen -> classify -> matrix -> synthesize ->
 * research-agenda mining) and assembles a complete, provenance-complete `MapRun`.
 *
 * Never throws: any stage failure is captured into the returned run's `status: "failed"` and
 * `error: { class, message }` (reliability rule 6 / FM-7 — the error names its class, never a
 * guessed cause). LLM-stage batch failures are handled internally by `callStructured` (re-ask
 * once, then quarantine) and never throw; the only realistic thrown error here is a retrieval
 * failure (network / NCBI circuit-open) or an unexpected bug, both caught below.
 */
export async function runPipeline(
  input: MapRunInput,
  deps: RunPipelineDeps,
  onEvent: OnPipelineEvent = NOOP_EVENT,
): Promise<MapRun> {
  const now = deps.now ?? Date.now;
  const id = deps.idGen ? deps.idGen() : randomUUID();
  const createdAt = nowIso(now);
  const run = emptyMapRun(id, input, createdAt, deps.taxonomy.version, deps.modelId ?? deps.modelClient.model);
  const timings: Record<string, number> = {};
  const quarantinedBatches: QuarantinedBatch[] = [];

  function fail(step: PipelineStepName, errorClass: ErrorClass, message: string): MapRun {
    onEvent({ step, status: "failed" });
    run.status = "failed";
    run.error = { class: errorClass, message };
    run.timings = timings;
    run.quarantined_batches = quarantinedBatches;
    return run;
  }

  // --- 1. Retrieve ----------------------------------------------------------------------
  // Resolve each model-calling stage to its client. Absent overrides fall back to the run's own
  // model, so an unrouted run is byte-for-byte what it was before.
  const modelFor = (stage: ModelStage): { client: ModelClient; modelId: string; throughput: ThroughputHints | undefined } => {
    const override = deps.stageModels?.[stage];
    return {
      client: override?.client ?? deps.modelClient,
      modelId: override?.modelId ?? deps.modelId ?? deps.modelClient.model,
      throughput: override?.throughput ?? deps.throughput,
    };
  };
  // Recorded for every stage, not only the routed ones: "which model produced this observation"
  // must be answerable from the run alone, without knowing what the defaults were that day.
  run.model_ids = {
    screen: modelFor("screen").modelId,
    classify: modelFor("classify").modelId,
    synthesize: modelFor("synthesize").modelId,
    research_agenda: modelFor("research_agenda").modelId,
  };

  onEvent({ step: "retrieve", status: "started" });
  let candidates: Study[];
  let executed: ExecutedQuery[];
  let synonymTerms: string[];
  let runSubject: RunSubject;
  try {
    const retrieveStart = now();
    const allQueries: RetrievalQuery[] = [];
    const allSynonymTerms: string[] = [];

    const subjects: RunSubject[] = [];
    for (const subjectName of input.subjects) {
      const syn = await expandDrug(subjectName, {
        fixture: deps.fixture,
        ...(deps.rxnorm ? { rxnorm: deps.rxnorm } : {}),
      });
      const subject = resolveSubject(syn);
      subjects.push(subject);
      const clause = toPubMedClause(syn);
      allQueries.push(...buildQueriesForSubject(clause, deps.taxonomy, toTaxonomySubject(subject)));
      allSynonymTerms.push(syn.base, ...syn.generics, ...syn.brands);
    }
    synonymTerms = dedupeCaseInsensitive(allSynonymTerms);
    const first = subjects[0]!;
    runSubject = subjects.length === 1 ? first : { ...first, basis: `${first.basis} (first of ${subjects.length} subjects decides)` };
    run.taxonomy_subject = runSubject;

    const result = await retrieve({
      queries: allQueries,
      http: deps.http,
      cache: deps.cache,
      pubmedConfig: deps.pubmedConfig,
      ...(deps.ctgovConfig ? { ctgovConfig: deps.ctgovConfig } : {}),
      ...(deps.rateLimiters ? { rateLimiters: deps.rateLimiters } : {}),
      ...(deps.retrievalCap !== undefined ? { cap: deps.retrievalCap } : {}),
      now,
    });
    candidates = result.candidates;
    executed = result.executed;

    timings.retrieve = now() - retrieveStart;
    run.queries = executed;
    run.candidates_count = candidates.length;
    // `retrieve()` runs its queries internally (retrieval/index.ts, out of scope for this
    // change) and returns only the finished list — there is no per-query hook to forward. Report
    // one progress tick per executed query anyway so the bar has real, query-accurate totals by
    // the time "done" fires, instead of jumping straight from "started" to 100%.
    for (let i = 0; i < executed.length; i++) {
      onEvent({ step: "retrieve", status: "progress", counts: { done: i + 1, total: executed.length } });
    }
    onEvent({ step: "retrieve", status: "done", counts: { candidates: candidates.length, queries: executed.length }, ms: timings.retrieve });
  } catch (err) {
    const errorClass: ErrorClass = isRetrievalError(err) ? err.class : "unknown";
    const message = err instanceof Error ? err.message : String(err);
    return fail("retrieve", errorClass, message);
  }
  const taxonomySubject: TaxonomySubject = toTaxonomySubject(runSubject);

  // --- 2. Screen --------------------------------------------------------------------------
  onEvent({ step: "screen", status: "started" });
  const screenStart = now();
  const screenResult = await screenStudies({
    studies: candidates,
    synonyms: synonymTerms,
    taxonomy: deps.taxonomy,
    ...(input.drug_roles !== undefined && input.drug_roles.length > 0 ? { scope: { drug_roles: input.drug_roles } } : {}),
    client: modelFor("screen").client,
    ...(deps.resultCache ? { cache: deps.resultCache } : {}),
    ...(modelFor("screen").throughput
      ? { batchSize: modelFor("screen").throughput!.batch_size, concurrency: modelFor("screen").throughput!.concurrency }
      : {}),
    onProgress: ({ done, total }) => onEvent({ step: "screen", status: "progress", counts: { done, total } }),
  });
  timings.screen = now() - screenStart;
  quarantinedBatches.push(...screenResult.quarantined);
  run.prompt_hashes.screen = screenResult.prompt_hash;
  // Until the screening sheet is a hashed JSON artifact (Phase 2), its version stands in here.
  run.prompt_hashes.screen_sheet = screenResult.sheet_version;
  // "Included" means counts toward the matrix: screened in AND not parked for review. A record
  // the sheet routed to review (unclear field, class-only mention) carries include:true so it is
  // never treated as an exclusion, but buildMatrix deliberately leaves it out — counting it here
  // would overstate the evidence base behind every claim the map makes.
  const parkedAtScreen = screenResult.studies.filter((s) => s.screen?.include === true && s.needs_review === true).length;
  const includedAfterScreen = screenResult.studies.filter((s) => s.screen?.include === true && s.needs_review !== true).length;
  // Candidates with no `screen` decision at all: their batch quarantined, so no model ever read
  // them. This is a third state alongside included and excluded, and the only one an absence
  // claim cannot account for — an excluded record was read and ruled out, an unscreened record
  // is simply unknown. Counted from the absence of a decision rather than from
  // `quarantined[].record_ids` so a batch that quarantines after a partial salvage cannot be
  // double-counted, and so a record dropped by any future path is still counted here.
  const unscreenedAtScreen = screenResult.studies.filter((s) => s.screen === undefined).length;
  const screenedAny = screenResult.studies.some((s) => s.screen !== undefined);
  if (!screenedAny && screenResult.quarantined.length > 0) {
    // Nothing was screened at all — every batch failed the same way (no credits, bad key,
    // endpoint down). Continuing would "classify" nothing and "synthesize" gaps from an empty
    // matrix, reporting a misleading "partial". Fail plainly with the provider's own reason.
    const first = screenResult.quarantined[0]!;
    return fail("screen", first.class, `Screening could not run: ${first.message}`);
  }
  onEvent({
    step: "screen",
    status: "done",
    counts: {
      included: includedAfterScreen,
      parked: parkedAtScreen,
      quarantined: screenResult.quarantined.length,
      // Records nobody read. Reported next to the ones that were, because it is the number that
      // decides whether this run may claim absence at all (see the synthesize step below).
      unscreened: unscreenedAtScreen,
    },
    ms: timings.screen,
  });

  // --- 3. Classify --------------------------------------------------------------------------
  onEvent({ step: "classify", status: "started" });
  const classifyStart = now();
  const classifyResult = await classifyStudies({
    studies: screenResult.studies,
    taxonomy: deps.taxonomy,
    subject: taxonomySubject,
    client: modelFor("classify").client,
    ...(deps.resultCache ? { cache: deps.resultCache } : {}),
    ...(deps.designSheet ? { designSheet: deps.designSheet } : {}),
    ...(modelFor("classify").throughput
      ? { batchSize: modelFor("classify").throughput!.batch_size, concurrency: modelFor("classify").throughput!.concurrency }
      : {}),
    onProgress: ({ done, total }) => onEvent({ step: "classify", status: "progress", counts: { done, total } }),
  });
  timings.classify = now() - classifyStart;
  quarantinedBatches.push(...classifyResult.quarantined);
  run.prompt_hashes.classify = classifyResult.prompt_hash;
  if (classifyResult.sheet_hash !== undefined) run.prompt_hashes.classify_sheet = classifyResult.sheet_hash;
  const classifiedCount = classifyResult.studies.filter((s) => s.classification !== undefined).length;
  onEvent({
    step: "classify",
    status: "done",
    counts: { classified: classifiedCount, quarantined: classifyResult.quarantined.length },
    ms: timings.classify,
  });

  run.studies = classifyResult.studies;
  run.included_count = includedAfterScreen;

  // --- 4. Matrix (pure function, no LLM/network — timed for parity with the other steps) ---
  onEvent({ step: "matrix", status: "started" });
  const matrixStart = now();
  const matrix: Matrix = buildMatrix(run.studies, deps.taxonomy, taxonomySubject);
  timings.matrix = now() - matrixStart;
  onEvent({ step: "matrix", status: "done", counts: { cells: matrix.cells.length }, ms: timings.matrix });

  // --- 5. Synthesize ------------------------------------------------------------------------
  onEvent({ step: "synthesize", status: "started" });
  const synthesizeStart = now();
  // What retrieval left behind (ADR-026): a capped query qualifies every absence claim.
  const retrievalShortfall = summarizeRetrieval(run.queries);
  // A role-scoped map speaks only for that role (ADR-027): the narratives must say so.
  const scopeForSynthesis =
    input.drug_roles !== undefined && input.drug_roles.length > 0
      ? { drug_roles: input.drug_roles, excluded_count: run.studies.filter((s) => s.screen?.rule === "S-08").length }
      : undefined;
  const synthesizeResult = await synthesize({
    matrix,
    studies: run.studies,
    taxonomy: deps.taxonomy,
    client: modelFor("synthesize").client,
    ...(input.analyst_note !== undefined ? { analystNote: input.analyst_note } : {}),
    // Every gap narrative is a claim of absence, and this is the corpus it is entitled to speak
    // for. synthesize() refuses to write narratives at all once too much of it went unread, and
    // otherwise puts the shortfall in the prompt so absence is qualified to what was screened
    // (see stages/synthesize.ts and prompts/synthesize.v3.md).
    evidenceBase: {
      candidates_count: run.candidates_count,
      included_count: includedAfterScreen,
      parked_count: parkedAtScreen,
      unscreened_count: unscreenedAtScreen,
      ...(retrievalShortfall !== undefined ? { retrieval: retrievalShortfall } : {}),
      ...(scopeForSynthesis !== undefined ? { scope: scopeForSynthesis } : {}),
    },
  });
  timings.synthesize = now() - synthesizeStart;
  if (synthesizeResult.quarantined) quarantinedBatches.push(synthesizeResult.quarantined);
  // A skipped synthesis (no candidates, or a corpus too incomplete to assert absence over) made
  // no call, so it records no prompt hash — a hash here would be indistinguishable from one that
  // actually produced narratives. Which of the two skips it was is in
  // `synthesizeResult.skip_reason`, surfaced on the step event below.
  if (synthesizeResult.prompt_hash !== undefined) run.prompt_hashes.synthesize = synthesizeResult.prompt_hash;
  run.gaps = synthesizeResult.gaps;
  // synthesize.ts is one call, not a batched loop (out of scope for this change) — report a
  // single done/1-of-1 progress tick rather than nothing, so the bar has a number for this step
  // too instead of sitting on the stale started-but-no-progress state.
  onEvent({ step: "synthesize", status: "progress", counts: { done: 1, total: 1 } });
  onEvent({
    step: "synthesize",
    status: "done",
    counts: {
      candidates: synthesizeResult.candidate_count,
      gaps: synthesizeResult.gaps.length,
      quarantined: synthesizeResult.quarantined ? 1 : 0,
      // 1 only for the incomplete-corpus refusal, never for the no-candidates skip: a map with
      // no gaps and a map whose gaps were withheld must not look the same in the run log.
      suppressed_incomplete_evidence: synthesizeResult.skip_reason === "evidence_base_incomplete" ? 1 : 0,
    },
    ms: timings.synthesize,
  });

  // --- 6. Research-agenda mining --------------------------------------------------------------
  onEvent({ step: "research_agenda", status: "started" });
  const agendaStart = now();
  const agendaResult = await mineResearchAgenda({
    studies: run.studies,
    taxonomy: deps.taxonomy,
    client: modelFor("research_agenda").client,
    ...(modelFor("research_agenda").throughput ? { concurrency: modelFor("research_agenda").throughput!.concurrency } : {}),
  });
  timings.research_agenda = now() - agendaStart;
  quarantinedBatches.push(...agendaResult.quarantined);
  run.prompt_hashes.research_agenda = agendaResult.prompt_hash;
  run.research_agenda = agendaResult.items;
  // researchAgenda.ts mines studies concurrently but is out of scope for this change (only
  // screen.ts/classify.ts/util.ts got a per-batch onProgress hook) — report one completion tick.
  onEvent({ step: "research_agenda", status: "progress", counts: { done: 1, total: 1 } });
  onEvent({
    step: "research_agenda",
    status: "done",
    counts: { items: agendaResult.items.length, quarantined: agendaResult.quarantined.length },
    ms: timings.research_agenda,
  });

  // --- Assemble -------------------------------------------------------------------------------
  // Provenance for how this run was paced (deliverable 3/4 of the throughput unit): total
  // retried model calls across every stage, plus the batch size/concurrency/TPM budget the run
  // used, folded into `timings` (a plain Record<string, number> — see MapRun in
  // @egm/shared/types.ts, out of scope for this change) rather than adding new MapRun fields.
  timings.model_retries =
    screenResult.retries + classifyResult.retries + synthesizeResult.retries + agendaResult.retries;
  if (deps.throughput) {
    timings.throughput_batch_size = deps.throughput.batch_size;
    timings.throughput_concurrency = deps.throughput.concurrency;
    if (deps.throughput.tokens_per_minute !== undefined) {
      timings.throughput_tokens_per_minute = deps.throughput.tokens_per_minute;
    }
  }
  run.timings = timings;
  if (quarantinedBatches.length > 0) run.quarantined_batches = quarantinedBatches;
  const status: RunStatus = quarantinedBatches.length > 0 ? "partial" : "done";
  run.status = status;

  return run;
}
