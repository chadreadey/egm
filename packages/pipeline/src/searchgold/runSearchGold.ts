// Live runner for the search gold set (eval/search). For one gold case it builds the same queries
// the pipeline builds (expandDrug with the bundled fixture -> buildQueriesForSubject), sends them to
// PubMed and ClinicalTrials.gov with the same cap and sort as retrieve(), and records which gold
// IDs land inside the cap. It also asks each database which gold IDs match at all, ignoring the
// cap, so a miss can be put down to the cap, the outcome filters or the drug name.
//
// Output is a SearchRun (packages/eval/src/search/types.ts), mode "live". Scoring lives in
// @egm/eval; this file only fetches.
import type { Taxonomy } from "@egm/shared";
import { toTaxonomySubject } from "@egm/shared";
import type { HttpClient } from "../retrieval/http";
import type { PubmedConfig } from "../retrieval/pubmed";
import { esearch } from "../retrieval/pubmed";
import { retrieveCtgov } from "../retrieval/ctgov";
import type { RateLimiter } from "../retrieval/rateLimit";
import { DEFAULT_RETRIEVAL_CAP } from "../retrieval/cap";
import { expandDrug, toPubMedClause } from "../synonyms/expand";
import type { BiosimilarFixture } from "../synonyms/purpleBook";
import { resolveSubject } from "../synonyms/modality";
import { buildQueriesForSubject } from "../orchestrator/runPipeline";

/** The parts of a search gold case this runner reads. */
export interface SearchGoldCaseInput {
  case_id: string;
  drug: { query_name: string };
  items: { ids: { pmid?: string; nct?: string } }[];
}

export interface SearchRunQueryOut {
  source: "pubmed" | "clinicaltrials.gov";
  query_string: string;
  cap: number;
  hit_count: number | null;
  retrieved_ids: string[] | null;
  gold_ids_within_cap: string[] | null;
  gold_ids_reachable?: string[] | null;
}

export interface SearchRunOut {
  schema_version: 1;
  case_id: string;
  mode: "live";
  captured_at: string;
  provenance: string;
  queries: SearchRunQueryOut[];
  diagnostics: {
    pubmed_reachable: string[];
    pubmed_drug_clause_matches_but_outcome_filters_drop: string[];
    pubmed_drug_clause_misses: string[];
    ctgov_reachable: string[];
  };
}

export interface RunSearchGoldOptions {
  http: HttpClient;
  pubmedConfig: PubmedConfig;
  taxonomy: Taxonomy;
  fixture: BiosimilarFixture;
  cap?: number;
  pubmedRateLimit?: RateLimiter;
  ctgovRateLimit?: RateLimiter;
  ctgovBaseUrl?: string;
  now?: () => Date;
}

/** Gold IDs per membership request. Keeps every GET URL well under NCBI's length limit. */
const ID_CHUNK = 100;

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

function intersect(gold: string[], got: Iterable<string>): string[] {
  const set = new Set(got);
  return gold.filter((id) => set.has(id)).sort();
}

/** Which of `pmids` the PubMed query matches, ignoring any cap. */
async function pubmedMembers(query: string, pmids: string[], opts: RunSearchGoldOptions): Promise<string[]> {
  const found: string[] = [];
  for (const part of chunks(pmids, ID_CHUNK)) {
    const res = await esearch(`(${query}) AND (${part.map((p) => `${p}[uid]`).join(" OR ")})`, {
      http: opts.http,
      config: opts.pubmedConfig,
      retmax: part.length,
      ...(opts.pubmedRateLimit ? { rateLimit: opts.pubmedRateLimit } : {}),
    });
    found.push(...res.pmids);
  }
  return intersect(pmids, found);
}

/** Which of `ncts` the ClinicalTrials.gov query matches, ignoring any cap. */
async function ctgovMembers(query: string, ncts: string[], opts: RunSearchGoldOptions): Promise<string[]> {
  const base = opts.ctgovBaseUrl ?? "https://clinicaltrials.gov/api/v2";
  const found: string[] = [];
  for (const part of chunks(ncts, ID_CHUNK)) {
    const params = new URLSearchParams({
      "query.term": query,
      "filter.ids": part.join(","),
      fields: "NCTId",
      pageSize: String(part.length),
      format: "json",
    });
    await opts.ctgovRateLimit?.acquire();
    const res = await opts.http.get(`${base}/studies?${params.toString()}`, { headers: { "User-Agent": "egm-pipeline/searchgold" } });
    const body = (await res.json()) as { studies?: { protocolSection?: { identificationModule?: { nctId?: string } } }[] };
    for (const s of body.studies ?? []) {
      const id = s.protocolSection?.identificationModule?.nctId;
      if (id) found.push(id);
    }
  }
  return intersect(ncts, found);
}

export async function runSearchGoldCase(gold: SearchGoldCaseInput, opts: RunSearchGoldOptions): Promise<SearchRunOut> {
  const cap = opts.cap ?? DEFAULT_RETRIEVAL_CAP;
  const pmids = [...new Set(gold.items.map((i) => i.ids.pmid).filter((x): x is string => !!x))].sort();
  const ncts = [...new Set(gold.items.map((i) => i.ids.nct).filter((x): x is string => !!x))].sort();

  const syn = await expandDrug(gold.drug.query_name, { fixture: opts.fixture });
  const clause = toPubMedClause(syn);
  const queries = buildQueriesForSubject(clause, opts.taxonomy, toTaxonomySubject(resolveSubject(syn)));

  const out: SearchRunQueryOut[] = [];
  const pubmedReachable = new Set<string>();
  const ctgovReachable = new Set<string>();

  for (const q of queries) {
    if (q.source === "pubmed") {
      const res = await esearch(q.query_string, {
        http: opts.http,
        config: opts.pubmedConfig,
        retmax: cap,
        ...(opts.pubmedRateLimit ? { rateLimit: opts.pubmedRateLimit } : {}),
      });
      const reachable = pmids.length ? await pubmedMembers(q.query_string, pmids, opts) : [];
      reachable.forEach((id) => pubmedReachable.add(id));
      out.push({
        source: "pubmed",
        query_string: q.query_string,
        cap,
        hit_count: res.count,
        retrieved_ids: res.pmids,
        gold_ids_within_cap: intersect(pmids, res.pmids),
        gold_ids_reachable: reachable,
      });
    } else {
      const res = await retrieveCtgov(q.query_string, {
        http: opts.http,
        cap,
        ...(opts.ctgovBaseUrl ? { config: { baseUrl: opts.ctgovBaseUrl } } : {}),
        ...(opts.ctgovRateLimit ? { rateLimit: opts.ctgovRateLimit } : {}),
      });
      const ids = res.studies.map((s) => s.nct_id).filter((x): x is string => !!x);
      const reachable = ncts.length ? await ctgovMembers(q.query_string, ncts, opts) : [];
      reachable.forEach((id) => ctgovReachable.add(id));
      out.push({
        source: "clinicaltrials.gov",
        query_string: q.query_string,
        cap,
        hit_count: res.hit_count,
        retrieved_ids: ids,
        gold_ids_within_cap: intersect(ncts, ids),
        gold_ids_reachable: reachable,
      });
    }
  }

  // Of the gold PMIDs no query reached: does the drug-name clause alone match them?
  const unreached = pmids.filter((p) => !pubmedReachable.has(p));
  const clauseHits = unreached.length ? await pubmedMembers(clause, unreached, opts) : [];

  return {
    schema_version: 1,
    case_id: gold.case_id,
    mode: "live",
    captured_at: (opts.now?.() ?? new Date()).toISOString().slice(0, 10),
    provenance:
      "Live run of packages/pipeline/src/searchgold against PubMed E-utilities and ClinicalTrials.gov v2, " +
      `using the pipeline's own query builder (fixture-only synonym expansion), cap ${cap}, relevance sort.`,
    queries: out,
    diagnostics: {
      pubmed_reachable: [...pubmedReachable].sort(),
      pubmed_drug_clause_matches_but_outcome_filters_drop: clauseHits,
      pubmed_drug_clause_misses: unreached.filter((p) => !clauseHits.includes(p)),
      ctgov_reachable: [...ctgovReachable].sort(),
    },
  };
}
