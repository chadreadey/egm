/**
 * Recall scorer for the search gold set. Pure functions: no I/O, no network.
 *
 * Every number is a share of the review's included studies. The plain-English meaning sits next
 * to each one in report.ts and eval/search/SCHEMA.md.
 */
import type {
  MissReason,
  Ratio,
  SearchAggregate,
  SearchCaseScore,
  SearchGoldCase,
  SearchGoldItem,
  SearchItemResult,
  SearchRun,
  SearchRunQuery,
  SearchScoreReport,
  SearchSource,
} from "./types";

export function ratio(numerator: number, denominator: number): Ratio {
  return { numerator, denominator, value: denominator === 0 ? null : numerator / denominator };
}

function idFor(item: SearchGoldItem, source: SearchSource): string | undefined {
  return source === "pubmed" ? item.ids.pmid : item.ids.nct;
}

function inCap(q: SearchRunQuery, id: string): boolean {
  if (q.gold_ids_within_cap?.includes(id)) return true;
  return q.retrieved_ids?.includes(id) ?? false;
}

function reachableIds(run: SearchRun, source: SearchSource): Set<string> {
  const out = new Set<string>();
  const diag = source === "pubmed" ? run.diagnostics?.pubmed_reachable : run.diagnostics?.ctgov_reachable;
  for (const id of diag ?? []) out.add(id);
  for (const q of run.queries) {
    if (q.source !== source) continue;
    for (const id of q.gold_ids_reachable ?? []) out.add(id);
    // Anything inside the cap obviously matches the query.
    for (const id of q.gold_ids_within_cap ?? []) out.add(id);
  }
  return out;
}

/** True when some query of this source could hold `id` inside its cap but nobody looked. */
function uncheckedQueryCouldHold(run: SearchRun, source: SearchSource, id: string): boolean {
  return run.queries.some((q) => {
    if (q.source !== source) return false;
    if (q.gold_ids_within_cap !== null || q.retrieved_ids !== null) return false;
    // Not checked inside the cap. If we know the query's reachable set, only an ID in it matters.
    if (q.gold_ids_reachable != null) return q.gold_ids_reachable.includes(id);
    return true;
  });
}

export function scoreItem(item: SearchGoldItem, run: SearchRun): SearchItemResult {
  const found_via: SearchSource[] = [];
  for (const source of ["pubmed", "clinicaltrials.gov"] as const) {
    const id = idFor(item, source);
    if (id !== undefined && run.queries.some((q) => q.source === source && inCap(q, id))) found_via.push(source);
  }
  const indexed = item.ids.pmid !== undefined || item.ids.nct !== undefined;
  const reachableBy = (["pubmed", "clinicaltrials.gov"] as const).filter((source) => {
    const id = idFor(item, source);
    return id !== undefined && reachableIds(run, source).has(id);
  });
  const found = found_via.length > 0;
  const result: SearchItemResult = {
    item_id: item.item_id,
    label: item.label,
    kind: item.kind,
    grey: item.grey,
    synonym_only: item.synonym_only,
    indexed,
    reachable: found || reachableBy.length > 0,
    found,
    found_via,
  };
  if (!found) result.miss_reason = missReason(item, run, reachableBy);
  return result;
}

function missReason(item: SearchGoldItem, run: SearchRun, reachableBy: SearchSource[]): MissReason {
  if (item.ids.pmid === undefined && item.ids.nct === undefined) return "no_database_id";
  if (reachableBy.length > 0) {
    const unchecked = reachableBy.some((source) => uncheckedQueryCouldHold(run, source, idFor(item, source)!));
    return unchecked ? "not_checked" : "beyond_cap";
  }
  const pmid = item.ids.pmid;
  if (pmid !== undefined) {
    if (run.diagnostics?.pubmed_drug_clause_misses?.includes(pmid)) return "drug_name_miss";
    if (run.diagnostics?.pubmed_drug_clause_matches_but_outcome_filters_drop?.includes(pmid)) return "outcome_filter_miss";
  }
  return "not_retrieved";
}

function countReasons(items: SearchItemResult[]): Partial<Record<MissReason, number>> {
  const out: Partial<Record<MissReason, number>> = {};
  for (const it of items) {
    if (it.miss_reason) out[it.miss_reason] = (out[it.miss_reason] ?? 0) + 1;
  }
  return out;
}

function share(items: SearchItemResult[], keep: (it: SearchItemResult) => boolean): Ratio {
  const pool = items.filter(keep);
  return ratio(pool.filter((it) => it.found).length, pool.length);
}

export function scoreCase(gold: SearchGoldCase, run: SearchRun): SearchCaseScore {
  if (gold.case_id !== run.case_id) {
    throw new Error(`run ${run.case_id} does not belong to case ${gold.case_id}`);
  }
  const items = gold.items.map((item) => scoreItem(item, run));
  return {
    case_id: gold.case_id,
    headline: gold.headline,
    mode: run.mode,
    recall: share(items, () => true),
    indexed_recall: share(items, (it) => it.indexed),
    reachable_recall: share(items, (it) => it.reachable),
    grey_recall: share(items, (it) => it.grey),
    synonym_only_recall: share(items, (it) => it.synonym_only === true),
    lost_to_cap: items.filter((it) => it.miss_reason === "beyond_cap").length,
    found_via_pubmed: items.filter((it) => it.found_via.includes("pubmed")).length,
    found_via_ctgov_only: items.filter((it) => it.found_via.length === 1 && it.found_via[0] === "clinicaltrials.gov").length,
    misses_by_reason: countReasons(items),
    items,
  };
}

function sumRatio(parts: Ratio[]): Ratio {
  return ratio(
    parts.reduce((n, r) => n + r.numerator, 0),
    parts.reduce((n, r) => n + r.denominator, 0),
  );
}

export function aggregate(scores: SearchCaseScore[]): SearchAggregate {
  const recalls = scores.map((s) => s.recall.value).filter((v): v is number => v !== null);
  const reasons: Partial<Record<MissReason, number>> = {};
  for (const s of scores) {
    for (const [k, v] of Object.entries(s.misses_by_reason) as [MissReason, number][]) reasons[k] = (reasons[k] ?? 0) + v;
  }
  return {
    cases: scores.length,
    micro_recall: sumRatio(scores.map((s) => s.recall)),
    macro_recall: recalls.length === 0 ? null : recalls.reduce((a, b) => a + b, 0) / recalls.length,
    micro_indexed_recall: sumRatio(scores.map((s) => s.indexed_recall)),
    micro_reachable_recall: sumRatio(scores.map((s) => s.reachable_recall)),
    micro_grey_recall: sumRatio(scores.map((s) => s.grey_recall)),
    micro_synonym_only_recall: sumRatio(scores.map((s) => s.synonym_only_recall)),
    lost_to_cap: scores.reduce((n, s) => n + s.lost_to_cap, 0),
    found_via_ctgov_only: scores.reduce((n, s) => n + s.found_via_ctgov_only, 0),
    misses_by_reason: reasons,
  };
}

/** Scores matched case/run pairs. Refuses to mix live and simulated runs in one report, so a
 *  simulated number can never sit inside a live average. */
export function scoreSearchGold(pairs: { gold: SearchGoldCase; run: SearchRun }[]): SearchScoreReport {
  if (pairs.length === 0) throw new Error("no case/run pairs to score");
  const modes = new Set(pairs.map((p) => p.run.mode));
  if (modes.size > 1) throw new Error("live and simulated runs cannot be scored together; score them separately");
  const cases = pairs.map((p) => scoreCase(p.gold, p.run));
  return {
    mode: pairs[0]!.run.mode,
    cases,
    headline: aggregate(cases.filter((c) => c.headline)),
    all: aggregate(cases),
  };
}
