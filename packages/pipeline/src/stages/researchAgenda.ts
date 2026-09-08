// EGM-31 — Research-agenda mining (ADR-016). Mines verbatim future-research/limitations quotes
// from studies classified into a review-type design (SLR in v1). Attributed leads, never
// derived gaps: kept structurally separate from GapNarrative and excluded from gap-precision
// scoring by construction (this module never touches Matrix or GapNarrative).

import { z } from "zod";
import type { ResearchAgendaItem, Study, Taxonomy, TaxonomyDesign } from "@egm/shared";
import { callStructured, maxTokensFor, type ModelClient } from "../llm/index.js";
import { loadPrompt } from "./promptLoader.js";
import type { QuarantinedBatch } from "./types.js";
import { mapWithConcurrency } from "./util.js";

export interface ResearchAgendaParams {
  studies: Study[];
  taxonomy: Taxonomy;
  client: ModelClient;
  concurrency?: number;
  /** Which design(s) count as a "review" whose future-research/limitations prose is worth
   * mining. Default: every design in `taxonomy.gap_rules.non_suppressing_columns` whose label
   * contains "review" (case-insensitive) — SLR in v1. Configurable because a future taxonomy
   * version may name its review column differently or add a second one. */
  isReviewDesign?: (design: TaxonomyDesign) => boolean;
}

export interface ResearchAgendaResult {
  items: ResearchAgendaItem[];
  quarantined: QuarantinedBatch[];
  prompt_hash: string;
  timing_ms: number;
  /** Total count of retried model calls across every study mined — see callStructured.ts. For
   * run provenance (runPipeline.ts's `timings.model_retries`). */
  retries: number;
}

const SYSTEM = "You are the Evidence Gap Mapper research-agenda assistant. Output only JSON matching the requested schema — no prose, no markdown fences.";

const researchAgendaSchema = z.object({
  items: z.array(
    z.object({
      quote: z.string(),
      section: z.enum(["future_research", "limitations", "other"]).optional(),
    }),
  ),
});

function defaultIsReviewDesign(design: TaxonomyDesign): boolean {
  return design.label.toLowerCase().includes("review");
}

/** Studies eligible for mining: included, classified into a review design, with source text to
 * read. `needs_review` studies are still mined — a record parked for human review may still be
 * a genuine SLR whose prose is worth surfacing; the review flag concerns the classification,
 * not the mined quotes. */
function isEligible(study: Study, reviewCodes: ReadonlySet<string>): boolean {
  if (study.screen?.include !== true) return false;
  if (study.classification === undefined) return false;
  if (!reviewCodes.has(study.classification.design)) return false;
  return (study.abstract ?? "").trim().length > 0;
}

export async function mineResearchAgenda(params: ResearchAgendaParams): Promise<ResearchAgendaResult> {
  const { studies, taxonomy, client } = params;
  const concurrency = params.concurrency ?? 4;
  const isReviewDesign = params.isReviewDesign ?? defaultIsReviewDesign;
  const start = Date.now();

  const reviewCodes = new Set(
    taxonomy.gap_rules.non_suppressing_columns.filter((code) => {
      const design = taxonomy.designs.find((d) => d.code === code);
      return design !== undefined && isReviewDesign(design);
    }),
  );

  const eligible = studies.filter((s) => isEligible(s, reviewCodes));

  const items: ResearchAgendaItem[] = [];
  const quarantined: QuarantinedBatch[] = [];
  let promptHashSeen: string | undefined;
  let retries = 0;

  await mapWithConcurrency(eligible, concurrency, async (study) => {
    const abstract = study.abstract ?? "";
    const template = loadPrompt("research-agenda.v1.md", {
      study_id: study.id,
      abstract,
      full_text: "", // Study carries no full_text field in @egm/shared/types.ts today (v1 gap).
    });
    promptHashSeen = template.prompt_hash;

    const sourceText = abstract; // full_text, when the type gains it, would be appended here.
    const maxTokens = maxTokensFor({ records: 4, estTokensPerRecord: 120, cap: 1024 });

    const result = await callStructured({
      client,
      schema: researchAgendaSchema,
      system: SYSTEM,
      user: template.text,
      maxTokens,
    });

    retries += result.retries;

    if (!result.ok) {
      quarantined.push({
        stage: "research_agenda",
        class: result.class,
        message: result.message,
        prompt_hash: result.prompt_hash,
        record_ids: [study.id],
      });
      return;
    }

    const rawItems = result.value.items ?? [];
    for (const item of rawItems) {
      if (typeof item.quote !== "string" || item.quote.length === 0) continue;
      // Verbatim guard (ADR-016): drop any quote that is not literally present in the source —
      // this is the only defense against an invented or paraphrased "attributed" lead.
      if (!sourceText.includes(item.quote)) continue;
      const agendaItem: ResearchAgendaItem = { study_id: study.id, quote: item.quote };
      if (item.section !== undefined) agendaItem.section = item.section;
      items.push(agendaItem);
    }
  });

  return {
    items,
    quarantined,
    prompt_hash: promptHashSeen ?? loadPrompt("research-agenda.v1.md", { study_id: "", abstract: "", full_text: "" }).prompt_hash,
    timing_ms: Date.now() - start,
    retries,
  };
}
