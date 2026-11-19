/**
 * Classification-only eval on a gold case ("oracle retrieval"): every gold study is handed to
 * the REAL classify stage as an included record, so retrieval and screening are held perfect and
 * any change in design accuracy or gap-claim precision is caused by classification alone.
 *
 * Used for the before/after comparison of classify.v1 (the model picks the design code) and
 * classify.v2 (the model reports design observations; the classification sheet derives the
 * code). Needs a real model provider: it never fabricates a classification.
 */

import type { GoldCase, MapRun, SourceTier, Study, Taxonomy, TaxonomySubject } from "@egm/shared";
import { classifyStudies, efetch, esearch, type LoadedDesignSheet, type ModelClient, type PubmedRetrieveOptions } from "@egm/pipeline";
import { findRunStudy, scoreRun } from "./score";
import type { EvalResult } from "./types";

/** One row of a case's records.json: what the classifier reads for a gold study. */
export interface GoldRecord {
  id: string;
  pmid?: string;
  doi?: string;
  nct_id?: string;
  title: string;
  year?: number;
  source_tier: SourceTier;
  /** Empty until fetched (`fetchAbstracts`) or pasted in by hand (conference abstracts). */
  abstract?: string;
}

export interface ClassifyGoldParams {
  records: GoldRecord[];
  gold: GoldCase;
  taxonomy: Taxonomy;
  client: ModelClient;
  /** Provenance label for the run (profile-prefixed model id). Defaults to `client.model`. */
  modelId?: string;
  /** Present: classify.v2 with this sheet. Absent: classify.v1. */
  designSheet?: LoadedDesignSheet;
  subject?: TaxonomySubject;
  batchSize?: number;
  concurrency?: number;
  pipelineVersion?: string;
}

export interface ClassifyGoldResult {
  run: MapRun;
  result: EvalResult;
}

/** The subject the gold template assumes: every `applies_to` constraint satisfied (biologic with
 * a substitutable alternative for taxonomy v1), matching score.ts's default. */
function biosimilarSubject(): TaxonomySubject {
  return { modality: "biologic", has_substitutable_alternative: true };
}

function asIncludedStudy(r: GoldRecord): Study {
  const study: Study = {
    id: r.id,
    title: r.title,
    source: "gold-oracle",
    source_tier: r.source_tier,
    needs_review: false,
    screen: { include: true, reason: "gold study (oracle retrieval and screening)" },
  };
  if (r.pmid !== undefined) study.pmid = r.pmid;
  if (r.doi !== undefined) study.doi = r.doi;
  if (r.nct_id !== undefined) study.nct_id = r.nct_id;
  if (r.year !== undefined) study.year = r.year;
  if (r.abstract !== undefined && r.abstract.trim() !== "") study.abstract = r.abstract;
  return study;
}

export async function classifyGoldCase(params: ClassifyGoldParams): Promise<ClassifyGoldResult> {
  const subject = params.subject ?? biosimilarSubject();
  const studies = params.records.map(asIncludedStudy);
  const classified = await classifyStudies({
    studies,
    taxonomy: params.taxonomy,
    subject,
    client: params.client,
    ...(params.designSheet ? { designSheet: params.designSheet } : {}),
    ...(params.batchSize !== undefined ? { batchSize: params.batchSize } : {}),
    ...(params.concurrency !== undefined ? { concurrency: params.concurrency } : {}),
  });

  const prompt_hashes: Record<string, string> = { classify: classified.prompt_hash };
  if (classified.sheet_hash !== undefined) prompt_hashes.classify_sheet = classified.sheet_hash;

  const run: MapRun = {
    id: `classify-gold-${params.gold.case_id}-${params.designSheet ? "v2" : "v1"}-${Date.now()}`,
    created_at: new Date().toISOString(),
    input: { subjects: [params.gold.drug], context: "classify-gold: oracle retrieval, every gold study included" },
    taxonomy_version: params.taxonomy.version,
    ...(params.pipelineVersion !== undefined ? { pipeline_version: params.pipelineVersion } : {}),
    model_id: params.modelId ?? params.client.model,
    prompt_hashes,
    queries: [],
    candidates_count: studies.length,
    included_count: studies.length,
    studies: classified.studies,
    gaps: [],
    research_agenda: [],
    status: classified.quarantined.length > 0 ? "partial" : "done",
    timings: { classify: classified.timing_ms },
    ...(classified.quarantined.length > 0 ? { quarantined_batches: classified.quarantined } : {}),
  };

  const result = scoreRun(run, params.gold, params.taxonomy, {
    subject,
    ...(params.pipelineVersion !== undefined ? { pipeline_version: params.pipelineVersion } : {}),
  });
  return { run, result };
}

/**
 * Fills empty abstracts from PubMed: by PMID, or by DOI through esearch (`<doi>[doi]`). Records
 * with neither (conference abstracts) keep whatever text records.json holds; a pasted abstract is
 * never overwritten. Returns the ids it could not fill, so the caller can say so.
 */
export async function fetchAbstracts(records: GoldRecord[], opts: PubmedRetrieveOptions): Promise<{ records: GoldRecord[]; unfilled: string[] }> {
  const out = records.map((r) => ({ ...r }));
  const pmidFor = new Map<string, string>();
  for (const r of out) {
    if (r.abstract !== undefined && r.abstract.trim() !== "") continue;
    if (r.pmid !== undefined) {
      pmidFor.set(r.id, r.pmid);
    } else if (r.doi !== undefined) {
      const hit = await esearch(`${r.doi}[doi]`, { ...opts, retmax: 2 });
      if (hit.pmids.length === 1) pmidFor.set(r.id, hit.pmids[0]!);
    }
  }
  const fetched = await efetch([...new Set(pmidFor.values())], opts);
  const byPmid = new Map(fetched.map((s) => [s.pmid, s]));
  const unfilled: string[] = [];
  for (const r of out) {
    if (r.abstract !== undefined && r.abstract.trim() !== "") continue;
    const pmid = pmidFor.get(r.id);
    const hit = pmid !== undefined ? byPmid.get(pmid) : undefined;
    if (hit?.abstract !== undefined && hit.abstract.trim() !== "") {
      r.abstract = hit.abstract;
      if (r.pmid === undefined && pmid !== undefined) r.pmid = pmid;
    } else {
      unfilled.push(r.id);
    }
  }
  return { records: out, unfilled };
}

/**
 * Indexes (into `records`, and so into `gold.studies`, which share an order) of records that carry
 * no abstract text. The classifier sees only a title for these, so a false gap whose evidence is
 * all title-only says something about the input, not about the classifier.
 */
export function titleOnlyIndexes(records: GoldRecord[]): number[] {
  const out: number[] = [];
  records.forEach((r, i) => {
    if (r.abstract === undefined || r.abstract.trim() === "") out.push(i);
  });
  return out;
}

export interface SummarizeOptions {
  /** From `titleOnlyIndexes(records)`: flags false gaps whose only gold evidence is title-only. */
  titleOnlyIndexes?: number[];
}

const TITLE_ONLY_MARK = "[title-only evidence]";

/** One-screen summary for a terminal: the numbers a before/after comparison reads. */
export function summarizeClassifyGold(label: string, gold: GoldCase, result: EvalResult, run: MapRun, opts: SummarizeOptions = {}): string {
  const pct = (n: number | null) => (n === null ? "n/a" : `${Math.round(n * 100)}%`);
  const d = result.classification.design;
  const g = result.gap_claims.precision;
  const wrong: string[] = [];
  const unclassified: string[] = [];
  for (const gs of gold.studies) {
    const s = findRunStudy(gs, run.studies);
    const c = s?.classification;
    if (c === undefined) {
      unclassified.push(gs.ref);
      continue;
    }
    if (c.design !== gs.design) {
      const why = c.design_rule !== undefined ? ` (sheet row ${c.design_rule}; model's own pick ${c.design_model ?? "?"}; study says "${c.design_verbatim ?? "not stated"}")` : "";
      wrong.push(`  - ${gs.ref}: ${c.design}, gold ${gs.design}${why}`);
    }
  }
  const titleOnly = new Set((opts.titleOnlyIndexes ?? []).map((i) => `gold-${i}`));
  const falseGapLabel = (f: EvalResult["gap_claims"]["false_gaps"][number]) => {
    const cell = `${f.outcome}|${f.design}`;
    const allTitleOnly = f.study_ids.length > 0 && f.study_ids.every((id) => titleOnly.has(id));
    return allTitleOnly ? `${cell} ${TITLE_ONLY_MARK}` : cell;
  };
  const titleOnlyRefs = (opts.titleOnlyIndexes ?? []).map((i) => gold.studies[i]?.ref ?? `gold-${i}`);
  return [
    `# ${label}`,
    `model ${run.model_id}; prompt ${run.prompt_hashes.classify?.slice(0, 12)}${run.prompt_hashes.classify_sheet ? `; sheet ${run.prompt_hashes.classify_sheet.slice(0, 12)}` : ""}`,
    `Design accuracy: ${d.correct} of ${d.total} classified gold studies got the gold design (${pct(d.accuracy)})`,
    `Gap-claim precision: ${g.numerator} of ${g.denominator} scored "this cell is empty" claims were truly empty (${pct(g.rate)})`,
    `False gaps: ${result.gap_claims.false_gaps.map(falseGapLabel).join(", ") || "none"}`,
    `Outcome tags: precision ${pct(result.classification.outcomes.precision)}, recall ${pct(result.classification.outcomes.recall)}`,
    ...(titleOnlyRefs.length > 0
      ? [`Classified from title only (no abstract text in records.json): ${titleOnlyRefs.join("; ")}. A false gap marked ${TITLE_ONLY_MARK} rests on these alone and measures the input, not the classifier.`]
      : []),
    ...(unclassified.length > 0 ? [`Not classified (parked for review or quarantined): ${unclassified.join("; ")}`] : []),
    ...(wrong.length > 0 ? ["Wrong design:", ...wrong] : ["Wrong design: none"]),
  ].join("\n");
}

/**
 * Across repeated runs of one arm (eval-framework.md: LLM steps run 3x, report mean and range).
 * Says which numbers moved between runs, so a single run's difference between two arms is not
 * read as a prompt effect when it is noise.
 */
export function summarizeRepeats(label: string, results: EvalResult[]): string {
  if (results.length < 2) return "";
  const pct = (n: number | null) => (n === null ? "n/a" : `${Math.round(n * 100)}%`);
  const designs = results.map((r) => r.classification.design);
  const gaps = results.map((r) => r.gap_claims.precision);
  const cellsPerRun = results.map((r) => new Set(r.gap_claims.false_gaps.map((f) => `${f.outcome}|${f.design}`)));
  const seen = new Set(cellsPerRun.flatMap((s) => [...s]));
  const everyRun = [...seen].filter((c) => cellsPerRun.every((s) => s.has(c))).sort();
  const someRuns = [...seen].filter((c) => !cellsPerRun.every((s) => s.has(c))).sort();
  const designRange = `${Math.min(...designs.map((d) => d.correct))}-${Math.max(...designs.map((d) => d.correct))} of ${designs[0]!.total}`;
  const gapRuns = gaps.map((g) => `${g.numerator} of ${g.denominator} (${pct(g.rate)})`).join("; ");
  return [
    `# ${label}: ${results.length} runs`,
    `Design accuracy across runs: ${designRange} correct`,
    `Gap-claim precision per run: ${gapRuns}`,
    `False gaps in every run: ${everyRun.join(", ") || "none"}`,
    `False gaps in some runs only (run-to-run noise, not a prompt effect): ${someRuns.join(", ") || "none"}`,
  ].join("\n");
}
