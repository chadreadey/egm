// Deterministic retrieval + dedup. docs/01-architecture/retrieval-layer.md.
// Backlog: EGM-4 (PubMed), EGM-5 (ClinicalTrials.gov v2), EGM-6 (dedup & normalization).
import type { ExecutedQuery, Study } from "@egm/shared";
import { dedupe } from "./dedup";
import type { RetrievalCache } from "./cache";
import type { HttpClient } from "./http";
import type { PubmedConfig } from "./pubmed";
import { PUBMED_SORT, retrievePubmed } from "./pubmed";
import type { CtgovConfig } from "./ctgov";
import { CTGOV_SORT, retrieveCtgov } from "./ctgov";
import type { RateLimiter } from "./rateLimit";
import { DEFAULT_RETRIEVAL_CAP } from "./cap";

export * from "./errors";
export * from "./http";
export * from "./rateLimit";
export * from "./cache";
export * from "./pubmed";
export * from "./ctgov";
export * from "./dedup";
export * from "./xml";
export * from "./cap";

export interface RetrievalQuery {
  source: "pubmed" | "clinicaltrials.gov";
  query_string: string;
}

export interface RetrieveOptions {
  queries: RetrievalQuery[];
  http: HttpClient;
  cache: RetrievalCache;
  pubmedConfig: PubmedConfig;
  ctgovConfig?: CtgovConfig;
  /** Per-query ceiling on records fetched from each source (EGM-37). Default
   * DEFAULT_RETRIEVAL_CAP. Recorded on every ExecutedQuery so the run states the ceiling it ran
   * under. */
  cap?: number;
  rateLimiters?: Partial<Record<RetrievalQuery["source"], RateLimiter>>;
  now?: () => number;
}

export interface RetrieveResult {
  candidates: Study[];
  executed: ExecutedQuery[];
}

const SORT_FOR: Record<RetrievalQuery["source"], string> = {
  pubmed: PUBMED_SORT,
  "clinicaltrials.gov": CTGOV_SORT,
};

async function runOneQuery(
  q: RetrievalQuery,
  cap: number,
  opts: RetrieveOptions,
): Promise<{ studies: Study[]; hit_count: number }> {
  const sort = SORT_FOR[q.source];
  const cached = await opts.cache.get(q.source, q.query_string, { cap, sort });
  if (cached) {
    return { studies: cached.hits, hit_count: cached.hit_count };
  }

  const rateLimit = opts.rateLimiters?.[q.source];

  let studies: Study[];
  let hit_count: number;
  if (q.source === "pubmed") {
    const res = await retrievePubmed(q.query_string, {
      http: opts.http,
      config: opts.pubmedConfig,
      retmax: cap,
      ...(rateLimit ? { rateLimit } : {}),
    });
    studies = res.studies;
    hit_count = res.hit_count;
  } else {
    const res = await retrieveCtgov(q.query_string, {
      http: opts.http,
      cap,
      ...(opts.ctgovConfig ? { config: opts.ctgovConfig } : {}),
      ...(rateLimit ? { rateLimit } : {}),
    });
    studies = res.studies;
    hit_count = res.hit_count;
  }

  await opts.cache.set(q.source, q.query_string, { hits: studies, hit_count, sort, cap });
  return { studies, hit_count };
}

/**
 * Runs every configured query (verbatim query strings, logged into provenance), unions
 * the normalized results, and dedupes. Cache hits skip the network entirely.
 */
export async function retrieve(opts: RetrieveOptions): Promise<RetrieveResult> {
  const now = opts.now ?? Date.now;
  const cap = opts.cap ?? DEFAULT_RETRIEVAL_CAP;
  const executed: ExecutedQuery[] = [];
  const allStudies: Study[] = [];

  for (const q of opts.queries) {
    const { studies, hit_count } = await runOneQuery(q, cap, opts);
    executed.push({
      source: q.source,
      query_string: q.query_string,
      hit_count,
      fetched_count: studies.length,
      cap,
      executed_at: new Date(now()).toISOString(),
    });
    allStudies.push(...studies);
  }

  const candidates = dedupe(allStudies);
  return { candidates, executed };
}
