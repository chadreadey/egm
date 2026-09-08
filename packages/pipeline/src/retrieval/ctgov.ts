// ClinicalTrials.gov API v2 retrieval. docs/01-architecture/retrieval-layer.md, backlog EGM-5.
import type { Study } from "@egm/shared";
import { RetrievalError } from "./errors";
import type { HttpClient } from "./http";
import type { RateLimiter } from "./rateLimit";

export interface CtgovConfig {
  baseUrl?: string;
}

export interface CtgovRetrieveOptions {
  http: HttpClient;
  config?: CtgovConfig;
  rateLimit?: RateLimiter;
  pageSize?: number;
}

const DEFAULT_BASE_URL = "https://clinicaltrials.gov/api/v2";
const DEFAULT_PAGE_SIZE = 20;

interface CtgovStudyJson {
  protocolSection?: {
    identificationModule?: {
      nctId?: string;
      briefTitle?: string;
      officialTitle?: string;
    };
    statusModule?: {
      overallStatus?: string;
      startDateStruct?: { date?: string };
    };
  };
}

interface CtgovResponse {
  studies?: CtgovStudyJson[];
  totalCount?: number;
}

function parseYear(dateStr: string | undefined): number | undefined {
  if (!dateStr) return undefined;
  const match = /\d{4}/.exec(dateStr);
  return match ? Number(match[0]) : undefined;
}

function statusNote(status: string | undefined): string | undefined {
  if (!status) return undefined;
  return `Recruitment status: ${status}`;
}

function normalizeStudy(raw: CtgovStudyJson): Study | undefined {
  const nctId = raw.protocolSection?.identificationModule?.nctId;
  if (!nctId) return undefined;
  const title =
    raw.protocolSection?.identificationModule?.briefTitle ??
    raw.protocolSection?.identificationModule?.officialTitle ??
    "(no title)";
  const year = parseYear(raw.protocolSection?.statusModule?.startDateStruct?.date);
  const abstract = statusNote(raw.protocolSection?.statusModule?.overallStatus);

  const study: Study = {
    id: nctId,
    nct_id: nctId,
    title,
    source: "clinicaltrials.gov",
    source_tier: "trials_registry",
    url: `https://clinicaltrials.gov/study/${nctId}`,
    needs_review: false,
  };
  if (year !== undefined) study.year = year;
  if (abstract !== undefined) study.abstract = abstract;
  return study;
}

export interface CtgovRetrieveResult {
  studies: Study[];
  hit_count: number;
}

/** Runs a single ClinicalTrials.gov v2 /studies search for one query string. */
export async function retrieveCtgov(query: string, opts: CtgovRetrieveOptions): Promise<CtgovRetrieveResult> {
  const baseUrl = opts.config?.baseUrl ?? DEFAULT_BASE_URL;
  const pageSize = opts.pageSize ?? DEFAULT_PAGE_SIZE;
  const params = new URLSearchParams({
    "query.term": query,
    pageSize: String(pageSize),
    format: "json",
  });
  await opts.rateLimit?.acquire();
  const res = await opts.http.get(`${baseUrl}/studies?${params.toString()}`, {
    headers: { "User-Agent": "egm-pipeline/retrieval" },
  });
  let body: CtgovResponse;
  try {
    body = (await res.json()) as CtgovResponse;
  } catch (err) {
    throw new RetrievalError("parse_error", `Failed to parse ClinicalTrials.gov JSON: ${(err as Error).message}`);
  }
  const rawStudies = body.studies ?? [];
  const studies: Study[] = [];
  for (const raw of rawStudies) {
    const study = normalizeStudy(raw);
    if (study) studies.push(study);
  }
  const hit_count = body.totalCount ?? studies.length;
  return { studies, hit_count };
}
