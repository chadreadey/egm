/**
 * Scores a MapRun against a GoldCase (EGM-14). See docs/02-evaluation/eval-framework.md for
 * the metric definitions and docs/02-evaluation/gold-set-schema.md for the gold shape.
 *
 * Studies are matched to gold rows on identifiers (pmid, normalized doi, nct_id) — the same
 * normalization ingest.ts uses for its duplicate check, so a study that would collide there
 * also matches here.
 */

import {
  buildMatrix,
  type Classification,
  type DesignCode,
  type GoldCase,
  type GoldGap,
  type GoldStudy,
  type MapRun,
  type Matrix,
  type MatrixCell,
  type OutcomeCode,
  type Study,
  type Taxonomy,
  type TaxonomySubject,
} from "@egm/shared";
import type {
  ClassificationMetrics,
  CountedRate,
  EvalResult,
  FacetAccuracy,
  GapCellRef,
  MissStage,
  PartialCoverageMetrics,
  RetrievalMetrics,
  ScreeningMetrics,
  StudyMiss,
} from "./types";

function rate(numerator: number, denominator: number): CountedRate {
  return { numerator, denominator, rate: denominator === 0 ? null : numerator / denominator };
}

function normalizeDoi(doi: string): string {
  return doi.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "");
}

function identifierKeys(s: { pmid?: string; doi?: string; nct_id?: string }): string[] {
  const keys: string[] = [];
  if (s.pmid !== undefined && s.pmid.trim() !== "") keys.push(`pmid:${s.pmid.trim()}`);
  if (s.doi !== undefined && s.doi.trim() !== "") keys.push(`doi:${normalizeDoi(s.doi)}`);
  if (s.nct_id !== undefined && s.nct_id.trim() !== "") keys.push(`nct_id:${s.nct_id.trim().toUpperCase()}`);
  return keys;
}

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Index run studies by every identifier they carry, so a gold study matches on any one, and by
 * normalized title for gold rows that carry no identifier at all. */
function indexRunStudies(studies: Study[]): Map<string, Study> {
  const index = new Map<string, Study>();
  for (const s of studies) {
    for (const key of identifierKeys(s)) index.set(key, s);
    const titleKey = `title:${normalizeTitle(s.title)}`;
    // Prefer an included record when two share a title (a poster and its duplicate), so a
    // correctly deduplicated run is not scored on the copy it dropped.
    const existing = index.get(titleKey);
    if (existing === undefined || (existing.screen?.include !== true && s.screen?.include === true)) index.set(titleKey, s);
  }
  return index;
}

/**
 * Identifiers first. Exact (normalized) title only when the gold row has NO identifier — the
 * conference-abstract case, where no PMID, DOI or NCT id exists to match on. The fallback is
 * automatic and exact, so it never becomes the hand adjudication gold-set-schema.md rules out.
 */
/** The run record a gold study matches (identifiers, then exact title for identifier-less rows). */
export function findRunStudy(gold: GoldStudy, studies: Study[]): Study | undefined {
  return matchGoldStudy(gold, indexRunStudies(studies));
}

function matchGoldStudy(gold: GoldStudy, index: Map<string, Study>): Study | undefined {
  const keys = identifierKeys(gold);
  for (const key of keys) {
    const hit = index.get(key);
    if (hit !== undefined) return hit;
  }
  if (keys.length === 0 && gold.title !== undefined && gold.title.trim() !== "") {
    return index.get(`title:${normalizeTitle(gold.title)}`);
  }
  return undefined;
}

/**
 * Derives a subject that satisfies every `applies_to` constraint in the taxonomy, so
 * `buildMatrix` renders every row the gold template assumes (the template pre-populates all
 * outcome x primary-design cells regardless of subject — gold cases are labeled against the
 * full profile). Callers may override via `opts.subject` for a narrower profile.
 */
function maximalSubject(taxonomy: Taxonomy): TaxonomySubject {
  let modality: string | undefined;
  for (const o of taxonomy.outcomes) {
    const rule = o.applies_to;
    if (rule !== "all" && rule.modality !== undefined && rule.modality.length > 0) {
      modality = rule.modality[0];
      break;
    }
  }
  const subject: TaxonomySubject = { has_substitutable_alternative: true };
  if (modality !== undefined) subject.modality = modality;
  return subject;
}

/** Turns a gold study row into a `Study` so we can run it through the same `buildMatrix`. */
function goldStudyAsStudy(gold: GoldStudy, index: number): Study {
  const classification: Classification = {
    design: gold.design,
    outcomes: gold.outcomes,
    population: gold.population,
    geography: gold.geography,
    indication: gold.indication,
  };
  return {
    id: `gold-${index}`,
    title: gold.ref,
    source: "gold",
    source_tier: gold.source_tier,
    screen: { include: true, reason: "gold-labeled" },
    needs_review: false,
    classification,
  };
}

function cellKey(outcome: OutcomeCode, design: DesignCode): string {
  return `${outcome}\u0000${design}`;
}

function indexCells(matrix: Matrix): Map<string, MatrixCell> {
  const m = new Map<string, MatrixCell>();
  for (const c of matrix.cells) m.set(cellKey(c.outcome, c.design), c);
  return m;
}

function indexGaps(gaps: GoldGap[]): Map<string, GoldGap> {
  const m = new Map<string, GoldGap>();
  for (const g of gaps) m.set(cellKey(g.outcome, g.design), g);
  return m;
}

// ---------------------------------------------------------------------------------------
// Retrieval
// ---------------------------------------------------------------------------------------

function scoreRetrieval(gold: GoldCase, index: Map<string, Study>): RetrievalMetrics {
  let mustFindFound = 0;
  let mustFindTotal = 0;
  let bonusFound = 0;
  let bonusTotal = 0;
  const missingMustFind: string[] = [];
  const missingBonus: string[] = [];

  for (const s of gold.studies) {
    const matched = matchGoldStudy(s, index) !== undefined;
    if (s.must_find) {
      mustFindTotal++;
      if (matched) mustFindFound++;
      else missingMustFind.push(s.ref);
    } else {
      bonusTotal++;
      if (matched) bonusFound++;
      else missingBonus.push(s.ref);
    }
  }

  return {
    must_find: rate(mustFindFound, mustFindTotal),
    bonus: rate(bonusFound, bonusTotal),
    missing_must_find: missingMustFind,
    missing_bonus: missingBonus,
  };
}

// ---------------------------------------------------------------------------------------
// Screening
// ---------------------------------------------------------------------------------------

function scoreScreening(gold: GoldCase, index: Map<string, Study>): ScreeningMetrics {
  let tp = 0;
  let fn = 0;
  let matched = 0;
  const excluded: Array<{ ref: string; reason: string }> = [];

  for (const s of gold.studies) {
    const run = matchGoldStudy(s, index);
    if (run === undefined) continue; // not retrieved -> a retrieval miss, not a screening one
    matched++;
    if (run.screen?.include === true) {
      tp++;
    } else {
      fn++;
      excluded.push({ ref: s.ref, reason: run.screen?.reason ?? "(no screen decision recorded)" });
    }
  }

  // Ground truth here has no negative-labeled examples (every gold study should be
  // included, by construction of the gold set) — see types.ts's ScreeningMetrics doc
  // comment and the unit report's ambiguity note. Precision is vacuous.
  const recall = matched === 0 ? null : tp / matched;
  const precision = tp === 0 && fn === 0 ? null : 1;
  const f1 = precision === null || recall === null || precision + recall === 0 ? null : (2 * precision * recall) / (precision + recall);

  return {
    matched,
    tp,
    fn,
    precision,
    recall,
    f1,
    over_exclusion_rate: rate(fn, matched),
    excluded,
  };
}

// ---------------------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------------------

function facetAccuracy<T>(pairs: Array<[T, T]>, equal: (a: T, b: T) => boolean): FacetAccuracy {
  let correct = 0;
  for (const [a, b] of pairs) if (equal(a, b)) correct++;
  return { correct, total: pairs.length, accuracy: pairs.length === 0 ? null : correct / pairs.length };
}

function scoreClassification(gold: GoldCase, index: Map<string, Study>): ClassificationMetrics {
  const designPairs: Array<[string, string]> = [];
  const confusion: Record<string, Record<string, number>> = {};
  const populationPairs: Array<[string, string]> = [];
  const geographyPairs: Array<[string, string]> = [];
  const indicationPairs: Array<[string, string]> = [];
  let outcomeTp = 0;
  let outcomeFp = 0;
  let outcomeFn = 0;

  for (const s of gold.studies) {
    const run = matchGoldStudy(s, index);
    if (run?.classification === undefined) continue; // not retrieved, or retrieved but never classified

    const c = run.classification;
    designPairs.push([s.design, c.design]);
    confusion[s.design] ??= {};
    confusion[s.design]![c.design] = (confusion[s.design]![c.design] ?? 0) + 1;

    populationPairs.push([s.population, c.population]);
    geographyPairs.push([s.geography, c.geography]);
    indicationPairs.push([s.indication.trim().toLowerCase(), c.indication.trim().toLowerCase()]);

    const goldOutcomes = new Set(s.outcomes);
    const predOutcomes = new Set(c.outcomes);
    for (const o of predOutcomes) {
      if (goldOutcomes.has(o)) outcomeTp++;
      else outcomeFp++;
    }
    for (const o of goldOutcomes) {
      if (!predOutcomes.has(o)) outcomeFn++;
    }
  }

  const outcomePrecision = outcomeTp + outcomeFp === 0 ? null : outcomeTp / (outcomeTp + outcomeFp);
  const outcomeRecall = outcomeTp + outcomeFn === 0 ? null : outcomeTp / (outcomeTp + outcomeFn);
  const outcomeF1 =
    outcomePrecision === null || outcomeRecall === null || outcomePrecision + outcomeRecall === 0
      ? null
      : (2 * outcomePrecision * outcomeRecall) / (outcomePrecision + outcomeRecall);

  return {
    design: {
      correct: designPairs.filter(([a, b]) => a === b).length,
      total: designPairs.length,
      accuracy: designPairs.length === 0 ? null : designPairs.filter(([a, b]) => a === b).length / designPairs.length,
      confusion,
    },
    outcomes: { tp: outcomeTp, fp: outcomeFp, fn: outcomeFn, precision: outcomePrecision, recall: outcomeRecall, f1: outcomeF1 },
    population: facetAccuracy(populationPairs, (a, b) => a === b),
    geography: facetAccuracy(geographyPairs, (a, b) => a === b),
    indication: facetAccuracy(indicationPairs, (a, b) => a === b),
  };
}

// ---------------------------------------------------------------------------------------
// Gap-claim precision (the ship gate) + partial coverage
// ---------------------------------------------------------------------------------------

function scoreGapsAndPartial(
  gold: GoldCase,
  taxonomy: Taxonomy,
  runMatrix: Matrix,
  goldMatrix: Matrix,
): { gap_claims: EvalResult["gap_claims"]; partial_coverage: PartialCoverageMetrics } {
  const runCells = indexCells(runMatrix);
  const goldCells = indexCells(goldMatrix);
  const goldGapsByCell = indexGaps(gold.true_gaps);

  let gapNumerator = 0;
  let gapDenominator = 0;
  const falseGaps: GapCellRef[] = [];
  const overClaims: GapCellRef[] = [];

  for (const outcome of runMatrix.outcomes) {
    for (const design of taxonomy.gap_rules.primary_evidence_columns) {
      const runCell = runCells.get(cellKey(outcome, design));
      if (runCell === undefined) continue; // row not in run's matrix (e.g. a suppressed row)

      const explicit = goldGapsByCell.get(cellKey(outcome, design));
      const goldCell = goldCells.get(cellKey(outcome, design));
      const goldHasEvidence = goldCell !== undefined && goldCell.count > 0;

      // Gold's opinion: explicit confident_empty wins; otherwise a gold study occupying the
      // cell is "evidence"; otherwise unknown (excluded from the denominator entirely).
      const goldOpinion: "confident_empty" | "evidence" | "unknown" =
        explicit?.status === "confident_empty" ? "confident_empty" : goldHasEvidence ? "evidence" : "unknown";

      if (runCell.state === "gap") {
        if (goldOpinion !== "unknown") {
          gapDenominator++;
          if (goldOpinion === "confident_empty") gapNumerator++;
          else falseGaps.push({ outcome, design, study_ids: goldCell?.study_ids ?? [] });
        }
      } else if (runCell.count > 0 && explicit?.status === "confident_empty") {
        // gold says confident_empty, the run filled the cell.
        overClaims.push({ outcome, design, study_ids: runCell.study_ids });
      }
    }
  }

  // Partial coverage — its own category (ADR-009), never folded into gap precision.
  let truePartialTotal = 0;
  let reportedAsEvidence = 0;
  let runPartialTotal = 0;
  let runPartialCorrect = 0;
  for (const outcome of runMatrix.outcomes) {
    for (const design of taxonomy.gap_rules.primary_evidence_columns) {
      const goldCell = goldCells.get(cellKey(outcome, design));
      const runCell = runCells.get(cellKey(outcome, design));
      if (goldCell === undefined || runCell === undefined) continue;

      if (goldCell.state === "partial") {
        truePartialTotal++;
        if (runCell.state === "evidence") reportedAsEvidence++;
      }
      if (runCell.state === "partial") {
        runPartialTotal++;
        if (goldCell.state === "partial") runPartialCorrect++;
      }
    }
  }

  return {
    gap_claims: {
      precision: rate(gapNumerator, gapDenominator),
      false_gaps: falseGaps,
      over_claims: overClaims,
    },
    partial_coverage: {
      claim_precision: rate(runPartialCorrect, runPartialTotal),
      reported_as_evidence: rate(reportedAsEvidence, truePartialTotal),
    },
  };
}

// ---------------------------------------------------------------------------------------
// Misses (diffReport.ts's input)
// ---------------------------------------------------------------------------------------

function buildMisses(gold: GoldCase, index: Map<string, Study>): StudyMiss[] {
  const misses: StudyMiss[] = [];
  for (const s of gold.studies) {
    const run = matchGoldStudy(s, index);
    const goldClassification = { design: s.design, outcomes: s.outcomes, population: s.population, geography: s.geography, indication: s.indication };

    let stage: MissStage;
    let reason: string | undefined;
    let predicted: StudyMiss["predicted"];

    if (run === undefined) {
      stage = "not_retrieved";
    } else if (run.screen?.include !== true) {
      stage = "excluded_at_screening";
      reason = run.screen?.reason ?? "(no screen decision recorded)";
    } else if (run.classification === undefined) {
      stage = "misclassified";
      reason = "included but never classified";
    } else {
      const c = run.classification;
      predicted = { design: c.design, outcomes: c.outcomes, population: c.population, geography: c.geography, indication: c.indication };
      const outcomesMatch = c.outcomes.length === s.outcomes.length && s.outcomes.every((o) => c.outcomes.includes(o));
      const designMatches = c.design === s.design;
      stage = designMatches && outcomesMatch ? "ok" : "misclassified";
    }

    const identifiers: StudyMiss["identifiers"] = {};
    if (s.pmid !== undefined) identifiers.pmid = s.pmid;
    if (s.doi !== undefined) identifiers.doi = s.doi;
    if (s.nct_id !== undefined) identifiers.nct_id = s.nct_id;

    const miss: StudyMiss = {
      ref: s.ref,
      identifiers,
      must_find: s.must_find,
      stage,
      gold: goldClassification,
    };
    if (reason !== undefined) miss.reason = reason;
    if (predicted !== undefined) miss.predicted = predicted;
    misses.push(miss);
  }
  return misses;
}

// ---------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------

export interface ScoreRunOptions {
  /** Overrides the inferred "every applies_to constraint satisfied" subject (see `maximalSubject`). */
  subject?: TaxonomySubject;
  /** MapRun carries no `pipeline_version` field today (see the unit's report) — pass it in explicitly. */
  pipeline_version?: string;
  /** ISO-8601. Defaults to now — this is when the eval ran, not when the MapRun was produced. */
  date?: string;
}

export function scoreRun(run: MapRun, gold: GoldCase, taxonomy: Taxonomy, options: ScoreRunOptions = {}): EvalResult {
  const index = indexRunStudies(run.studies);
  const subject = options.subject ?? maximalSubject(taxonomy);

  const runMatrix = buildMatrix(run.studies, taxonomy, subject);
  const goldMatrix = buildMatrix(gold.studies.map(goldStudyAsStudy), taxonomy, subject);

  const { gap_claims, partial_coverage } = scoreGapsAndPartial(gold, taxonomy, runMatrix, goldMatrix);

  return {
    pipeline_version: options.pipeline_version ?? "unknown",
    prompt_hashes: run.prompt_hashes,
    taxonomy_version: run.taxonomy_version,
    model_id: run.model_id,
    date: options.date ?? new Date().toISOString(),
    case_id: gold.case_id,
    retrieval: scoreRetrieval(gold, index),
    screening: scoreScreening(gold, index),
    classification: scoreClassification(gold, index),
    gap_claims,
    partial_coverage,
    synthesize: { ratings: null },
    misses: buildMisses(gold, index),
  };
}
