/**
 * Search gold set (recall layer). One case = one published systematic review's included-studies
 * list for one drug, plus the review's own search strategy. It tests the retrieval step only: did
 * our search put each included study in front of a screener? See eval/search/SCHEMA.md.
 */

export type SearchItemKind = "journal_article" | "conference_abstract" | "letter" | "hta_report";

export interface SearchGoldItemIds {
  pmid?: string;
  nct?: string;
  doi?: string;
}

export interface SearchGoldVerification {
  /** "verified": the ID was looked up and matches the review's reference.
   *  "citation_only": the review cites it but there is no PubMed or registry ID to look up. */
  status: "verified" | "citation_only";
  method: string;
  checked_at: string;
  note?: string;
}

export interface SearchGoldItem {
  item_id: string;
  label: string;
  title?: string;
  ids: SearchGoldItemIds;
  related_ids?: Record<string, string>;
  kind: SearchItemKind;
  /** Grey literature: conference abstracts, HTA reports and other non-journal sources. */
  grey: boolean;
  /** True when the PubMed title and abstract never use the generic name (checked with
   *  "<generic>[tiab]"), so only a brand, code or class name could find it by text.
   *  null when the item has no PMID, or was not checked. */
  synonym_only: boolean | null;
  names_in_record?: string[];
  verification: SearchGoldVerification;
}

export interface SearchGoldReview {
  citation: string;
  pmid?: string;
  pmcid?: string;
  doi?: string;
  review_type: string;
  search_date: string;
  databases: string[];
  search_strings: string[];
  limits?: string;
  included_count_stated?: string;
}

export interface SearchGoldCase {
  case_id: string;
  schema_version: 1;
  /** Headline cases are systematic reviews with a reported search; others (narrative reviews)
   *  are kept for coverage but left out of the headline averages. */
  headline: boolean;
  drug: { query_name: string; also_known_as: string[] };
  indication: string;
  scope_note?: string;
  review: SearchGoldReview;
  items: SearchGoldItem[];
}

export type SearchSource = "pubmed" | "clinicaltrials.gov";

export interface SearchRunQuery {
  source: SearchSource;
  query_string: string;
  /** Per-query ceiling on records retrieved (DEFAULT_RETRIEVAL_CAP in the pipeline). */
  cap: number;
  /** Total records the source says match the query, before the cap. */
  hit_count: number | null;
  /** The IDs actually retrieved (PMIDs or NCT IDs), when captured. */
  retrieved_ids: string[] | null;
  /** Gold IDs inside the capped result. null = not checked for this query. */
  gold_ids_within_cap: string[] | null;
  /** Gold IDs that match the query at all, ignoring the cap. Absent or null = not checked. */
  gold_ids_reachable?: string[] | null;
}

export interface SearchRunDiagnostics {
  /** Gold PMIDs matched by at least one PubMed query, ignoring the cap. */
  pubmed_reachable?: string[];
  /** Gold PMIDs the drug-name clause matches on its own, but every outcome filter drops. */
  pubmed_drug_clause_matches_but_outcome_filters_drop?: string[];
  /** Gold PMIDs the drug-name clause itself does not match. */
  pubmed_drug_clause_misses?: string[];
  /** Gold NCT IDs matched by the ClinicalTrials.gov query, ignoring the cap. */
  ctgov_reachable?: string[];
}

export interface SearchRun {
  schema_version: 1;
  case_id: string;
  /** "live": real API responses. "simulated": anything else. Never mix the two in one report. */
  mode: "live" | "simulated";
  captured_at: string;
  provenance: string;
  queries: SearchRunQuery[];
  diagnostics?: SearchRunDiagnostics;
  notes?: string[];
}

export type MissReason =
  /** No PMID and no NCT ID: neither database can return it (most conference abstracts). */
  | "no_database_id"
  /** The drug-name part of the query does not match the record. */
  | "drug_name_miss"
  /** The drug name matches, but none of the outcome filters do. */
  | "outcome_filter_miss"
  /** It matches a query but sits below the per-query cap in relevance order. */
  | "beyond_cap"
  /** It matches a query whose capped result was not checked. */
  | "not_checked"
  /** It has an ID, matches no query, and the run carries no diagnosis. */
  | "not_retrieved";

export interface SearchItemResult {
  item_id: string;
  label: string;
  kind: SearchItemKind;
  grey: boolean;
  synonym_only: boolean | null;
  indexed: boolean;
  reachable: boolean;
  found: boolean;
  found_via: SearchSource[];
  miss_reason?: MissReason;
}

/** A share with its parts, so a reader can check the arithmetic. value is null when the
 *  denominator is 0 (nothing to measure), never 0. */
export interface Ratio {
  numerator: number;
  denominator: number;
  value: number | null;
}

export interface SearchCaseScore {
  case_id: string;
  headline: boolean;
  mode: SearchRun["mode"];
  recall: Ratio;
  indexed_recall: Ratio;
  reachable_recall: Ratio;
  grey_recall: Ratio;
  synonym_only_recall: Ratio;
  lost_to_cap: number;
  found_via_pubmed: number;
  found_via_ctgov_only: number;
  misses_by_reason: Partial<Record<MissReason, number>>;
  items: SearchItemResult[];
}

export interface SearchAggregate {
  cases: number;
  /** Pooled: every item from every case counts once. */
  micro_recall: Ratio;
  /** Average of each case's recall, so a big case does not drown a small one. */
  macro_recall: number | null;
  micro_indexed_recall: Ratio;
  micro_reachable_recall: Ratio;
  micro_grey_recall: Ratio;
  micro_synonym_only_recall: Ratio;
  lost_to_cap: number;
  found_via_ctgov_only: number;
  misses_by_reason: Partial<Record<MissReason, number>>;
}

export interface SearchScoreReport {
  mode: SearchRun["mode"];
  cases: SearchCaseScore[];
  headline: SearchAggregate;
  all: SearchAggregate;
}
