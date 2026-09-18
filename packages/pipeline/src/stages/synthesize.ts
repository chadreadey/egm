// Step 4 — Synthesize (docs/01-architecture/agent-pipeline.md). Single call producing one gap
// narrative per ranked candidate cell (at most 3), skipped when there are none. Payer gaps are ranked first (ADR-010); `gap_type` is
// assigned deterministically by THIS module from the matrix, never trusted from the model —
// GapNarrative carries no outcome/row field, so the only reliable way to know which row a
// narrative concerns is to hand the model an already-ranked, fixed list of candidate cells and
// require one narrative per candidate, in order (see prompts/synthesize.v1.md).

import type { GapNarrative, Matrix, MatrixCell, Study, Taxonomy } from "@egm/shared";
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

export interface SynthesizeParams {
  matrix: Matrix;
  studies: Study[];
  taxonomy: Taxonomy;
  client: ModelClient;
  /** Free-text analyst note (ADR-015) — may widen the assumed-feasible design set. */
  analystNote?: string;
  maxTokens?: number;
}

export interface SynthesizeResult {
  /** One narrative per ranked candidate when the call succeeds; fewer only on a salvaged partial
   * or a quarantine (in which case `quarantined` is set and the run must surface the shortfall,
   * never fabricate). Empty, with no model call, when the matrix has no candidates. */
  gaps: GapNarrative[];
  /** How many candidate cells were ranked for narration (0–3). */
  candidate_count: number;
  /** True when there were no candidates, so no model call was made. */
  skipped?: true;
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

  const candidates = rankCandidateGaps(matrix, 3);
  const gapCandidatesText = candidates.length > 0
    ? candidates.map((c, i) => renderCandidate(c, taxonomy, i)).join("\n")
    : "";

  const template = loadPrompt("synthesize.v2.md", {
    gap_candidates: gapCandidatesText,
    study_titles: renderStudyTitles(studies),
    analyst_note: params.analystNote ?? "",
  });

  if (candidates.length === 0) {
    return { gaps: [], candidate_count: 0, skipped: true, timing_ms: Date.now() - start, retries: 0 };
  }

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

  return { gaps, candidate_count: candidates.length, prompt_hash: template.prompt_hash, timing_ms: Date.now() - start, retries: result.retries };
}
