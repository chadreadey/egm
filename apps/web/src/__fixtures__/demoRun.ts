/**
 * Illustrative demo data for the run view (EGM-2 / EGM-29 / EGM-11 skeleton).
 *
 * IMPORTANT: this is fabricated to exercise every cell state and badge combination,
 * not transcribed from real literature. Keep the "Illustrative data" caveat visible
 * anywhere this fixture is rendered (App.tsx does).
 *
 * The design reference this unit was pointed at (an M0 HTML prototype at
 * .../scratchpad/egm-matrix.html, with `D` and `STUDIES` objects to transcribe) was
 * NOT present on disk in this environment — see this unit's final report. This
 * fixture is therefore authored directly against taxonomy_v1.json and the ADRs
 * rather than transcribed from that prototype.
 */
import type { ExecutedQuery, GapNarrative, Study, Taxonomy } from "@egm/shared";
import taxonomyV1Json from "./taxonomy_v1.json";
import { buildDemoMatrix } from "./buildDemoMatrix";
import type { Exclusion } from "../components/ProvenancePanel";
import type { PipelineStep } from "../components/PipelineTracker";

export const demoTaxonomy = taxonomyV1Json as unknown as Taxonomy;

type Pop = "adult" | "pediatric" | "mixed" | "unclear";
type Geo = "US" | "non-US" | "multinational" | "unclear";

interface CellPlan {
  outcome: string;
  design: string;
  count: number;
  population: Pop;
  geography: Geo;
  indication?: string;
}

/** One study per unit of `count`, all sharing the same coverage pattern (fixture only). */
function makeStudies(plan: CellPlan): Study[] {
  const out: Study[] = [];
  for (let i = 0; i < plan.count; i += 1) {
    const id = `${plan.outcome}-${plan.design}-${i + 1}`;
    out.push({
      id,
      title: `${plan.outcome} evidence from a ${plan.design} record (${id})`,
      source: plan.design === "CLM" ? "commercial claims database" : "PubMed",
      source_tier: "indexed",
      year: 2020 + (i % 5),
      screen: { include: true, reason: "Meets biosimilar-switching PICO; not a duplicate." },
      classification: {
        design: plan.design,
        outcomes: [plan.outcome],
        population: plan.population,
        geography: plan.geography,
        indication: plan.indication ?? "ulcerative colitis",
      },
      needs_review: false,
    });
  }
  return out;
}

const plans: CellPlan[] = [
  // EFF — rich RCT evidence, partial cohort (adult+US only), one XS, some SLR; CLM empty -> payer gap.
  { outcome: "EFF", design: "RCT", count: 5, population: "mixed", geography: "multinational" },
  { outcome: "EFF", design: "COH", count: 2, population: "adult", geography: "US" },
  { outcome: "EFF", design: "XS", count: 1, population: "mixed", geography: "multinational" },
  { outcome: "EFF", design: "SLR", count: 3, population: "mixed", geography: "multinational" },

  // PER — cohort-heavy (8+), one partial claims record; RCT/XS empty gaps.
  { outcome: "PER", design: "COH", count: 9, population: "mixed", geography: "multinational" },
  { outcome: "PER", design: "CLM", count: 1, population: "adult", geography: "US" },

  // SWB — cohort evidence; one pediatric/ex-US-only SLR record (partial, badges PEDS + EX-US).
  { outcome: "SWB", design: "COH", count: 4, population: "mixed", geography: "multinational" },
  { outcome: "SWB", design: "SLR", count: 1, population: "pediatric", geography: "non-US" },

  // SAF — evidence across RCT/COH/SLR; partial claims record (adult+US only).
  { outcome: "SAF", design: "RCT", count: 6, population: "mixed", geography: "multinational" },
  { outcome: "SAF", design: "COH", count: 3, population: "mixed", geography: "multinational" },
  { outcome: "SAF", design: "CLM", count: 2, population: "adult", geography: "US" },
  { outcome: "SAF", design: "SLR", count: 2, population: "mixed", geography: "multinational" },

  // IMM — no studies anywhere: RCT/COH/CLM/XS all gap, SLR/ECON not scoreable, CLM empty -> payer gap.

  // HCRU — cohort + claims evidence, one economic model.
  { outcome: "HCRU", design: "COH", count: 5, population: "mixed", geography: "multinational" },
  { outcome: "HCRU", design: "CLM", count: 3, population: "mixed", geography: "multinational" },
  { outcome: "HCRU", design: "ECON", count: 1, population: "mixed", geography: "multinational" },

  // COST — three economic models, no claims analysis: ADR-010 payer gap despite ECON evidence.
  { outcome: "COST", design: "ECON", count: 3, population: "mixed", geography: "multinational" },

  // PRO — some RCT + XS evidence; CLM empty -> payer gap even with RCT evidence present.
  { outcome: "PRO", design: "RCT", count: 2, population: "mixed", geography: "multinational" },
  { outcome: "PRO", design: "XS", count: 1, population: "mixed", geography: "multinational" },
];

export const demoStudies: Study[] = plans.flatMap(makeStudies);

export const demoMatrix = buildDemoMatrix(demoStudies, demoTaxonomy);

/** Every indication actually studied in this illustrative run — for the "n/N IND" badge. */
export const demoTotalIndications = 3;

export const demoGaps: GapNarrative[] = [
  {
    q: "Do anti-drug antibody rates differ after a mandated non-medical switch?",
    why: "IMM has zero studies in any primary-evidence column — the immunogenicity question is entirely unstudied for this drug.",
    d: "A retrospective cohort comparing trough levels and ADA titers pre/post switch using an existing biosimilar registry.",
    gap_type: "cell",
  },
  {
    q: "What is the total cost of care after switching, using administrative claims rather than a model?",
    why: "COST holds three economic models and zero claims analyses — a payer gap per ADR-010: models never substitute for observed claims evidence.",
    d: "A claims-based pre/post cost analysis using a commercial or Medicare database, matched on time since switch.",
    gap_type: "payer",
  },
  {
    q: "Does switch-back behavior differ between US and non-US adult populations?",
    why: "SWB evidence exists but the only SLR record covering it is pediatric/ex-US only — the adult, US-specific question remains unanswered by any primary study.",
    d: "A US claims or registry cohort tracking switch-back events in an adult population with at least 12 months follow-up.",
    gap_type: "cell",
  },
];

export const demoQueries: ExecutedQuery[] = [
  {
    source: "PubMed",
    query_string:
      '("ustekinumab"[tiab] OR "Stelara"[tiab] OR "Wezlana"[tiab] OR "ustekinumab-auub"[tiab]) AND ("switch"[tiab] OR "switching"[tiab] OR "interchangeab*"[tiab])',
    hit_count: 214,
    fetched_count: 214,
    cap: 300,
    executed_at: "2026-08-14T09:12:00Z",
  },
  {
    source: "PubMed",
    query_string: '("ustekinumab"[tiab]) AND ("immunogenicity"[tiab] OR "anti-drug antibod*"[tiab])',
    hit_count: 41,
    fetched_count: 41,
    cap: 300,
    executed_at: "2026-08-14T09:12:04Z",
  },
  {
    source: "ClinicalTrials.gov",
    query_string: 'cond=ulcerative colitis&intr=ustekinumab&term=switch',
    hit_count: 18,
    fetched_count: 18,
    cap: 300,
    executed_at: "2026-08-14T09:12:11Z",
  },
];

export const demoExclusions: Exclusion[] = [
  {
    study_id: "EX-1",
    title: "Ustekinumab pharmacokinetics in healthy volunteers: a phase 1 study",
    reason: "No switching event; healthy-volunteer PK study, not a clinical population.",
  },
  {
    study_id: "EX-2",
    title: "Conference abstract: real-world persistence after biosimilar transition (superseded)",
    reason: "Superseded by full-paper record; conference abstract retained in provenance only.",
  },
];

export const demoPipeline: PipelineStep[] = [
  { name: "Retrieve", state: "done", count: demoQueries.reduce((n, q) => n + (q.fetched_count ?? 0), 0) },
  { name: "Screen", state: "done", count: demoStudies.length + demoExclusions.length },
  { name: "Classify", state: "done", count: demoStudies.length },
  { name: "Synthesize", state: "active" },
];
