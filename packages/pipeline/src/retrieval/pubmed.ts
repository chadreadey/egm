// PubMed retrieval via NCBI E-utilities (esearch -> efetch).
// docs/01-architecture/retrieval-layer.md, backlog EGM-4.
// NCBI etiquette (docs/03-engineering/security-privacy.md): tool name + contact email on
// every request, plus a descriptive User-Agent.
import type { Study } from "@egm/shared";
import { RetrievalError } from "./errors";
import type { HttpClient } from "./http";
import type { RateLimiter } from "./rateLimit";
import { extractAllTagBlocks, extractAttr, extractTag } from "./xml";

export interface PubmedConfig {
  /** Short tool name identifying this application to NCBI, e.g. "evidence-gap-mapper". */
  tool: string;
  /** Contact email, required by NCBI etiquette. */
  email: string;
  apiKey?: string;
  baseUrl?: string;
}

export interface PubmedRetrieveOptions {
  http: HttpClient;
  config: PubmedConfig;
  rateLimit?: RateLimiter;
  retmax?: number;
}

const DEFAULT_BASE_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const DEFAULT_RETMAX = 20;

function userAgent(config: PubmedConfig): string {
  return `${config.tool} (${config.email}); egm-pipeline/retrieval`;
}

function buildParams(config: PubmedConfig, extra: Record<string, string>): URLSearchParams {
  const params = new URLSearchParams(extra);
  params.set("tool", config.tool);
  params.set("email", config.email);
  if (config.apiKey) params.set("api_key", config.apiKey);
  return params;
}

interface EsearchResponse {
  esearchresult?: {
    count?: string;
    idlist?: string[];
  };
}

export interface EsearchResult {
  pmids: string[];
  count: number;
}

export async function esearch(query: string, opts: PubmedRetrieveOptions): Promise<EsearchResult> {
  const baseUrl = opts.config.baseUrl ?? DEFAULT_BASE_URL;
  const retmax = opts.retmax ?? DEFAULT_RETMAX;
  const params = buildParams(opts.config, {
    db: "pubmed",
    retmode: "json",
    retmax: String(retmax),
    term: query,
  });
  await opts.rateLimit?.acquire();
  const res = await opts.http.get(`${baseUrl}/esearch.fcgi?${params.toString()}`, {
    headers: { "User-Agent": userAgent(opts.config) },
  });
  let body: EsearchResponse;
  try {
    body = (await res.json()) as EsearchResponse;
  } catch (err) {
    throw new RetrievalError("parse_error", `Failed to parse esearch JSON: ${(err as Error).message}`);
  }
  const idlist = body.esearchresult?.idlist ?? [];
  const count = Number(body.esearchresult?.count ?? idlist.length);
  return { pmids: idlist, count: Number.isNaN(count) ? idlist.length : count };
}

function pubmedIdFor(pmid: string): Study["id"] {
  return pmid;
}

/** Parses one <PubmedArticle> block into a Study. Returns undefined if it has no PMID. */
function parseArticle(block: string): Study | undefined {
  const pmid = extractTag(block, "PMID");
  if (!pmid) return undefined;

  const titleRaw = extractTag(block, "ArticleTitle") ?? "";
  const title = titleRaw.trim();

  const abstractBlockMatch = /<Abstract>[\s\S]*?<\/Abstract>/i.exec(block)?.[0];
  let abstract: string | undefined;
  if (abstractBlockMatch) {
    const parts = extractAllTagBlocks(abstractBlockMatch, "AbstractText").map((textBlock) => {
      const label = extractAttr(textBlock, "AbstractText", "Label");
      const text = extractTag(textBlock, "AbstractText") ?? "";
      return label ? `${label}: ${text}` : text;
    });
    abstract = parts.filter((p) => p.trim().length > 0).join(" ") || undefined;
  }

  let year: number | undefined;
  const pubDateMatch = /<PubDate>[\s\S]*?<\/PubDate>/i.exec(block)?.[0];
  if (pubDateMatch) {
    const yearText = extractTag(pubDateMatch, "Year");
    if (yearText) {
      year = Number(yearText);
    } else {
      const medlineDate = extractTag(pubDateMatch, "MedlineDate");
      const match = medlineDate ? /\d{4}/.exec(medlineDate) : null;
      if (match) year = Number(match[0]);
    }
  }
  if (year !== undefined && Number.isNaN(year)) year = undefined;

  let doi: string | undefined;
  const idListMatch = /<ArticleIdList>[\s\S]*?<\/ArticleIdList>/i.exec(block)?.[0];
  if (idListMatch) {
    for (const idBlock of extractAllTagBlocks(idListMatch, "ArticleId")) {
      const idType = extractAttr(idBlock, "ArticleId", "IdType");
      if (idType && idType.toLowerCase() === "doi") {
        doi = extractTag(idBlock, "ArticleId");
        break;
      }
    }
  }

  const study: Study = {
    id: pubmedIdFor(pmid),
    pmid,
    title: title.length > 0 ? title : "(no title)",
    source: "pubmed",
    source_tier: "indexed",
    url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    needs_review: false,
  };
  if (year !== undefined) study.year = year;
  if (abstract !== undefined) study.abstract = abstract;
  if (doi !== undefined) study.doi = doi;
  return study;
}

export function parseEfetchXml(xml: string): Study[] {
  const blocks = extractAllTagBlocks(xml, "PubmedArticle");
  const studies: Study[] = [];
  for (const block of blocks) {
    const study = parseArticle(block);
    if (study) studies.push(study);
  }
  return studies;
}

export async function efetch(pmids: string[], opts: PubmedRetrieveOptions): Promise<Study[]> {
  if (pmids.length === 0) return [];
  const baseUrl = opts.config.baseUrl ?? DEFAULT_BASE_URL;
  const params = buildParams(opts.config, {
    db: "pubmed",
    rettype: "abstract",
    retmode: "xml",
    id: pmids.join(","),
  });
  await opts.rateLimit?.acquire();
  const res = await opts.http.get(`${baseUrl}/efetch.fcgi?${params.toString()}`, {
    headers: { "User-Agent": userAgent(opts.config) },
  });
  const xml = await res.text();
  return parseEfetchXml(xml);
}

export interface PubmedRetrieveResult {
  studies: Study[];
  hit_count: number;
}

/** Runs esearch then efetch for one query string, returning normalized Study records. */
export async function retrievePubmed(query: string, opts: PubmedRetrieveOptions): Promise<PubmedRetrieveResult> {
  const { pmids, count } = await esearch(query, opts);
  const studies = await efetch(pmids, opts);
  return { studies, hit_count: count };
}
