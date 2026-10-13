// Step 4 — Synthesize (docs/01-architecture/agent-pipeline.md). Single call producing one gap
// narrative per ranked candidate cell (at most 3), skipped when there are none. Payer gaps are ranked first (ADR-010); `gap_type` is
// assigned deterministically by THIS module from the matrix, never trusted from the model —
// GapNarrative carries no outcome/row field, so the only reliable way to know which row a
// narrative concerns is to hand the model an already-ranked, fixed list of candidate cells and
// require one narrative per candidate, in order (see prompts/synthesize.v3.md).
//
// This stage is also where the product's central promise is kept or broken. A gap narrative is a
// claim of absence, and prompt-contracts-v2.md ("Synthesis") rests the whole map on that claim
// being defensible. It is only defensible over a corpus that was actually read, so the
// orchestrator hands in an `EvidenceBase` and this module does two things with it: refuses to
// generate anything once the unread share crosses MAX_UNSCREENED_SHARE_FOR_NARRATIVES, and
// otherwise puts the shortfall in the prompt so the model qualifies its absence language. The
// motivating run retrieved 57 candidates, quarantined three screening batches, mapped 9 studies,
// and shipped "no claims-based evidence exists for verapamil's real-world effectiveness" — a
// statement about the literature made from 16% of the corpus. `status: "partial"` was set and the
// narratives read exactly as they would from a complete run, which is the failure: run-level
// status does not travel with the sentence a researcher reads aloud.

import type { GapNarrative, Matrix, MatrixCell, RetrievalShortfall, Study, Taxonomy } from "@egm/shared";
import {
  callStructured,
  maxTokensFor,
  gapNarrativeItemSchema,
  synthesizeSchema,
  type ModelClient,
  type SynthesizeBatch,
} from "../llm/index.js";
import { loadPrompt } from "./promptLoader.js";
import type { QuarantinedBatch } from "./types.js";

/**
 * How much of the run's retrieved corpus was actually read, as counted by the orchestrator after
 * screening. This is the scope of every claim a narrative makes, so it travels with the call and
 * back out on the result rather than being recomputed from `studies` here: `studies` alone cannot
 * distinguish "screened and excluded" from "never screened", and the difference is the whole
 * point (a quarantined screening batch leaves records with no `screen` decision at all).
 */
export interface EvidenceBase {
  /** Records retrieved for this run (`MapRun.candidates_count`). */
  candidates_count: number;
  /** Screened in and counted toward the matrix: `screen.include` and not parked for review. */
  included_count: number;
  /** Screened in but held in the review tray — read, but deliberately outside the matrix. */
  parked_count: number;
  /** Candidates with NO screen decision at all, because their screening batch quarantined.
   * Nobody, model or human, has read these: they are the records an absence claim cannot see. */
  unscreened_count: number;
  /** What retrieval left behind before screening began (ADR-026). Absent → unknown, which can
   * never render COMPLETE. Qualifies absence language; never suppresses narratives — the cap is a
   * deliberate, logged input, not a failure. */
  retrieval?: RetrievalShortfall;
  /** The run's drug-role scope (ADR-027) and how many screened records S-08 excluded for it. A
   * scoped map can never speak for the drug as a whole, so it never renders COMPLETE. */
  scope?: { drug_roles: readonly string[]; excluded_count: number };
}

/** Why synthesis returned no narratives without making a call. Two different facts, deliberately
 * not one flag: `no_candidates` means the matrix found nothing to narrate (a complete, honest
 * result — possibly a map with no gaps at all), while `evidence_base_incomplete` means the matrix
 * did offer candidates and this module refused to narrate them because too much of the corpus was
 * never read. A reader of run provenance must be able to tell a quiet map from a censored one. */
export type SynthesizeSkipReason = "no_candidates" | "evidence_base_incomplete";

/**
 * Share of retrieved candidates that may go unread before this stage refuses to write gap
 * narratives at all.
 *
 * PROVISIONAL (prompt-contracts-v2.md's sheet convention: provisional rows are binding until the
 * domain partner rules). The number is engineering's, not hers, and the rationale is the failure
 * it is built to catch rather than any clinical standard:
 *
 * The smallest unit of screening loss is one batch. At the default batch size of 12 records and
 * the 40-70 candidates an M1 run retrieves, a single quarantined batch is ~17-30% of the corpus.
 * A threshold above that band would let a whole lost batch pass silently, and a whole lost batch
 * is exactly the production defect: 57 candidates, three batches quarantined, 36 records never
 * read, and three confident "no claims-based evidence exists for X" narratives shipped anyway.
 * 10% sits below one batch's share of any realistic run, so losing a batch always suppresses,
 * while the sub-batch stragglers a split-and-retry can drop (one or two records out of ~57, ~3%)
 * still produce a map — with the shortfall in the prompt and absence language qualified to it.
 *
 * At exactly the threshold the call proceeds; only a share strictly above it suppresses.
 */
export const MAX_UNSCREENED_SHARE_FOR_NARRATIVES = 0.1;

/** Unread share of the corpus, 0 when nothing was retrieved (no corpus, no shortfall). */
export function unscreenedShare(base: EvidenceBase): number {
  if (base.candidates_count <= 0) return 0;
  return base.unscreened_count / base.candidates_count;
}

export interface SynthesizeParams {
  matrix: Matrix;
  studies: Study[];
  taxonomy: Taxonomy;
  client: ModelClient;
  /** Free-text analyst note (ADR-015) — may widen the assumed-feasible design set. */
  analystNote?: string;
  /** How complete this run's evidence base is. Optional only because callers other than the
   * orchestrator (tests, one-off scripts) have no screening counts to give; an absent summary is
   * treated as UNREPORTED, which qualifies absence language in the prompt but cannot suppress the
   * call, since "we were not told" is not evidence that the corpus is incomplete. */
  evidenceBase?: EvidenceBase;
  maxTokens?: number;
}

export interface SynthesizeResult {
  /** One narrative per ranked candidate when the call succeeds; fewer only on a salvaged partial
   * or a quarantine (in which case `quarantined` is set and the run must surface the shortfall,
   * never fabricate). Empty, with no model call, when the matrix has no candidates or when the
   * evidence base was too incomplete to assert absence over (see `skip_reason`). */
  gaps: GapNarrative[];
  /** How many candidate cells were ranked for narration (0–3). Nonzero on a suppressed run: the
   * gaps were found, they were just not narrated. */
  candidate_count: number;
  /** True when no model call was made, whatever the reason. `skip_reason` names which. */
  skipped?: true;
  /** Machine-readable reason for `skipped`. Always present when `skipped` is. */
  skip_reason?: SynthesizeSkipReason;
  /** The evidence base this run's claims were scoped to, echoed for provenance — present
   * whenever the caller supplied one, including on the suppression path (it is the evidence FOR
   * the suppression). */
  evidence_base?: EvidenceBase;
  /** Absent when the call was skipped: no call, no prompt hash to record in provenance. */
  prompt_hash?: string;
  timing_ms: number;
  quarantined?: QuarantinedBatch;
  /** Count of retried model calls for this single call — see callStructured.ts. For run
   * provenance (runPipeline.ts's `timings.model_retries`). */
  retries: number;
}

const SYSTEM = "You are the Evidence Gap Mapper synthesis assistant. Output only JSON matching the requested schema — no prose, no markdown fences. Never include internal or system XML tags in your response.";

interface GapCandidate {
  outcome: string;
  design: string;
  gap_type: "payer" | "coverage" | "cell";
  cell: MatrixCell;
}

/** Ranks candidate gap cells: payer gaps first (ADR-010), then partial-coverage cells, then
 * ordinary empty primary-evidence cells. Returns at most `limit` candidates. */
function rankCandidateGaps(matrix: Matrix, limit: number): GapCandidate[] {
  const candidates: GapCandidate[] = [];
  const taken = new Set<string>();
  const cellKey = (c: MatrixCell): string => `${c.outcome}\u0000${c.design}`;

  // 1. Payer gaps: one candidate per row in payer_gap_rows, using its flagged empty payer cell.
  for (const outcome of matrix.payer_gap_rows) {
    const cell = matrix.cells.find((c) => c.outcome === outcome && c.flags.includes("payer_gap"));
    if (cell === undefined) continue;
    candidates.push({ outcome, design: cell.design, gap_type: "payer", cell });
    taken.add(cellKey(cell));
  }

  // 2. Partial-coverage cells (ADR-009): studied, but not completely.
  for (const cell of matrix.cells) {
    if (candidates.length >= limit) break;
    if (cell.state !== "partial") continue;
    if (taken.has(cellKey(cell))) continue;
    candidates.push({ outcome: cell.outcome, design: cell.design, gap_type: "coverage", cell });
    taken.add(cellKey(cell));
  }

  // 3. Ordinary empty primary-evidence cells.
  for (const cell of matrix.cells) {
    if (candidates.length >= limit) break;
    if (cell.state !== "gap") continue;
    if (taken.has(cellKey(cell))) continue;
    candidates.push({ outcome: cell.outcome, design: cell.design, gap_type: "cell", cell });
    taken.add(cellKey(cell));
  }

  return candidates.slice(0, limit);
}

function renderCandidate(c: GapCandidate, taxonomy: Taxonomy, index: number): string {
  const outcome = taxonomy.outcomes.find((o) => o.code === c.outcome);
  const design = taxonomy.designs.find((d) => d.code === c.design);
  const label = `${index + 1}. Outcome ${c.outcome}${outcome ? ` (${outcome.label})` : ""} x Design ${c.design}${design ? ` (${design.label})` : ""}`;
  const detail = c.gap_type === "payer"
    ? "PAYER GAP — the claims/administrative-database cell for this outcome is empty."
    : c.gap_type === "coverage"
      ? `Partial coverage — ${c.cell.count} stud${c.cell.count === 1 ? "y" : "ies"} found, but not across the full population/geography/indication set.`
      : `Empty — 0 studies found for this outcome x design cell.`;
  return `${label}\n   ${detail}`;
}

function retrievalShort(r: RetrievalShortfall | undefined): boolean {
  return r !== undefined && (r.capped_queries > 0 || r.unread_count > 0);
}

function renderRetrieval(r: RetrievalShortfall): string {
  const parts: string[] = [];
  if (r.capped_queries > 0) {
    parts.push(
      `${r.capped_queries} quer${r.capped_queries === 1 ? "y" : "ies"} matched more records than the retrieval cap, ` +
        `leaving up to ${r.beyond_cap_count} matched records never retrieved`,
    );
  }
  if (r.unread_count > 0) {
    parts.push(`${r.unread_count} matched record${r.unread_count === 1 ? "" : "s"} could not be read from the source`);
  }
  return `Retrieval stopped short: ${parts.join("; ")}. Nobody has read those records either.`;
}

function renderScope(scope: NonNullable<EvidenceBase["scope"]>): string {
  const n = scope.excluded_count;
  return [
    `SCOPE — this map covers only records where the drug's role is ${scope.drug_roles.join(", ")}; ` +
      `${n} screened record${n === 1 ? " was" : "s were"} excluded for another drug role.`,
    "Every sentence about absence must name this scope (for example \"among the screened records where the drug is",
    "the comparator\") and must never be stated as a fact about the drug as a whole.",
  ].join("\n");
}

/** Renders the evidence-base shortfall for `{{evidence_base}}`. The verdict word (COMPLETE /
 * INCOMPLETE / UNREPORTED) is what the prompt branches on, so it leads the line and is never
 * left for the model to infer from the numbers. It covers retrieval as well as screening: a
 * record the cap never fetched is as unread as one whose screening batch failed. Percentages are
 * rounded for reading, but the verdict is decided from exact counts, never from the rounded text. */
function renderEvidenceBase(base: EvidenceBase | undefined): string {
  if (base === undefined) {
    return [
      "UNREPORTED — the caller did not report how much of the retrieved corpus was screened,",
      "so the scope of this evidence base is unknown. Treat it as incomplete.",
    ].join("\n");
  }
  const share = unscreenedShare(base);
  const pct = Math.round(share * 100);
  const counts =
    `${base.candidates_count} candidate record${base.candidates_count === 1 ? "" : "s"} were retrieved: ` +
    `${base.included_count} screened in and counted toward the map, ` +
    `${base.parked_count} parked for human review, ` +
    `${base.unscreened_count} never screened at all.`;
  const retrievalLine = base.retrieval !== undefined && retrievalShort(base.retrieval) ? [renderRetrieval(base.retrieval)] : [];
  const scopeLine = base.scope !== undefined ? [renderScope(base.scope)] : [];
  if (base.unscreened_count > 0) {
    return [
      `INCOMPLETE — ${base.unscreened_count} of ${base.candidates_count} candidate records (${pct}%) were never`,
      "screened, because their screening batch failed. Nobody has read them, so nothing in this map",
      "can speak for them.",
      counts,
      ...retrievalLine,
      ...scopeLine,
    ].join("\n");
  }
  if (retrievalLine.length > 0) {
    return [
      "INCOMPLETE — every retrieved record was screened, but not every matched record was retrieved.",
      ...retrievalLine,
      counts,
      ...scopeLine,
    ].join("\n");
  }
  if (base.retrieval === undefined) {
    return [
      "UNREPORTED — every retrieved record was screened, but retrieval coverage was not reported,",
      "so how much the sources matched beyond what was retrieved is unknown. Treat it as incomplete.",
      counts,
      ...scopeLine,
    ].join("\n");
  }
  if (scopeLine.length > 0) {
    return [
      "INCOMPLETE — every matched record was retrieved and screened, but this map is restricted by drug role.",
      ...scopeLine,
      counts,
    ].join("\n");
  }
  return `COMPLETE — every matched record was retrieved and every retrieved record was screened. ${counts}`;
}

function renderStudyTitles(studies: Study[]): string {
  const titles = studies
    .filter((s) => s.screen?.include === true)
    .map((s) => s.title)
    .filter((t, i, arr) => arr.indexOf(t) === i);
  return titles.length > 0 ? titles.map((t) => `- ${t}`).join("\n") : "(no included studies)";
}

export async function synthesize(params: SynthesizeParams): Promise<SynthesizeResult> {
  const { matrix, studies, taxonomy, client } = params;
  const start = Date.now();

  const evidenceBase = params.evidenceBase;
  const evidenceBaseEcho = evidenceBase !== undefined ? { evidence_base: evidenceBase } : {};

  const candidates = rankCandidateGaps(matrix, 3);

  if (candidates.length === 0) {
    // Nothing to narrate. This is a complete answer, not a suppressed one — keep it distinguishable
    // from the incomplete-corpus path below, which has candidates it is deliberately not narrating.
    return {
      gaps: [],
      candidate_count: 0,
      skipped: true,
      skip_reason: "no_candidates",
      ...evidenceBaseEcho,
      timing_ms: Date.now() - start,
      retries: 0,
    };
  }

  // The corpus is too unread for a claim of absence to mean anything. Suppress rather than
  // qualify: past the threshold, no wording makes "no evidence exists" defensible, and a
  // narrative hedged into meaninglessness still occupies the slot where the researcher expects a
  // finding. The gaps stay countable in `candidate_count` (they are real cells, computed from the
  // matrix, rows 2-3 of the seven questions) — only the generated prose is withheld, which is
  // precisely the split prompt-contracts-v2.md draws between computed and generated rows.
  // No model call means no `prompt_hash`, matching the no-candidates path: provenance never
  // records a hash for a call that did not happen.
  if (evidenceBase !== undefined && unscreenedShare(evidenceBase) > MAX_UNSCREENED_SHARE_FOR_NARRATIVES) {
    return {
      gaps: [],
      candidate_count: candidates.length,
      skipped: true,
      skip_reason: "evidence_base_incomplete",
      evidence_base: evidenceBase,
      timing_ms: Date.now() - start,
      retries: 0,
    };
  }

  const template = loadPrompt("synthesize.v3.md", {
    gap_candidates: candidates.map((c, i) => renderCandidate(c, taxonomy, i)).join("\n"),
    evidence_base: renderEvidenceBase(evidenceBase),
    study_titles: renderStudyTitles(studies),
    analyst_note: params.analystNote ?? "",
  });

  // Floor the budget at three records' worth. Sizing purely by candidate count would hand a
  // one-candidate run ~308 tokens for a question, a rationale, and a named dataset — and unlike
  // the batched stages, synthesis has no split-and-retry path: one truncation quarantines the
  // only call, since a lone truncated record salvages to nothing.
  const BUDGET_FLOOR_RECORDS = 3;
  const maxTokens = params.maxTokens
    ?? maxTokensFor({ records: Math.max(candidates.length, BUDGET_FLOOR_RECORDS), estTokensPerRecord: 220, cap: 2048 });

  const result = await callStructured({
    client,
    schema: synthesizeSchema(candidates.length),
    system: SYSTEM,
    user: template.text,
    // Temperature 0 is for screen/classify; synthesize is prose and uses the model's default
    // (callStructured itself defaults an omitted temperature to 0, so "default" here must be
    // passed explicitly — 1 is the Anthropic Messages API's own default when unspecified).
    temperature: 1,
    maxTokens,
    salvage: { arrayKey: "gaps", item: gapNarrativeItemSchema },
  });

  if (!result.ok) {
    return {
      gaps: [],
      candidate_count: candidates.length,
      prompt_hash: template.prompt_hash,
      ...evidenceBaseEcho,
      timing_ms: Date.now() - start,
      quarantined: {
        stage: "synthesize",
        class: result.class,
        message: result.message,
        prompt_hash: result.prompt_hash,
        record_ids: candidates.map((c) => `${c.outcome}:${c.design}`),
      },
      retries: result.retries,
    };
  }

  const rawGaps: SynthesizeBatch["gaps"] = result.value.gaps ?? [];
  const gaps: GapNarrative[] = rawGaps.map((gap, i) => {
    const candidate = candidates[i];
    const narrative: GapNarrative = { q: gap.q, why: gap.why, d: gap.d };
    if (candidate !== undefined) narrative.gap_type = candidate.gap_type;
    return narrative;
  });

  return {
    gaps,
    candidate_count: candidates.length,
    prompt_hash: template.prompt_hash,
    ...evidenceBaseEcho,
    timing_ms: Date.now() - start,
    retries: result.retries,
  };
}
