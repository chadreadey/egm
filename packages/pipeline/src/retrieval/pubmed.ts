// PubMed retrieval via NCBI E-utilities (esearch -> efetch).
// docs/01-architecture/retrieval-layer.md, backlog EGM-4.
// NCBI etiquette (docs/03-engineering/security-privacy.md): tool name + contact email on
// every request, plus a descriptive User-Agent.
import type { Study } from "@egm/shared";
import { RetrievalError } from "./errors";
import type { HttpClient } from "./http";
import type { RateLimiter } from "./rateLimit";
import { extractAllTagBlocks, extractAttr, extractTag } from "./xml";
import { DEFAULT_RETRIEVAL_CAP } from "./cap";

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
  /** Per-query ceiling on PMIDs asked of esearch (EGM-37). Default DEFAULT_RETRIEVAL_CAP; clamped
   * to ESEARCH_RETMAX_MAX, E-utilities' documented limit. */
  retmax?: number;
}

const DEFAULT_BASE_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
/** E-utilities refuses retmax above this. */
const ESEARCH_RETMAX_MAX = 10_000;
/** PMIDs per efetch request. NCBI asks for POST beyond ~200 ids; 100 keeps every GET URL short
 * of that with room for the tool/email/api_key params. */
const EFETCH_CHUNK = 100;
/** The literal `sort` value esearch is sent. Exported so the cache can key on the same string
 * (cache.ts: a differently-ordered top-N is a different set). */
export const PUBMED_SORT = "relevance";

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
  const retmax = Math.min(opts.retmax ?? DEFAULT_RETRIEVAL_CAP, ESEARCH_RETMAX_MAX);
  const params = buildParams(opts.config, {
    db: "pubmed",
    retmode: "json",
    retmax: String(retmax),
    sort: PUBMED_SORT,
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

/** Parses one <PubmedArticle> or <PubmedBookArticle> block into a Study. Returns undefined if
 * it has no PMID.
 *
 * A <PubmedBookArticle> is an NCBI Bookshelf document — in this domain, mostly HTA reports
 * (CADTH pharmacoeconomic reviews, NICE appraisals, drug class reviews). Its fields sit under
 * <BookDocument> rather than <MedlineCitation>, but under the same tag names this function
 * already reads, with one difference: a whole-book record has a <BookTitle> and no
 * <ArticleTitle>; a chapter has both, and the chapter's own title is the one that names it. */
function parseArticle(block: string): Study | undefined {
  const pmid = extractTag(block, "PMID");
  if (!pmid) return undefined;

  const titleRaw = extractTag(block, "ArticleTitle") ?? extractTag(block, "BookTitle") ?? "";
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

/** Every record efetch returned, in the order it returned them. Journal articles and Bookshelf
 * documents are matched in ONE pass so interleaved records keep the source's (relevance) order;
 * matching each kind separately would group them. esearch counts both kinds, so reading only
 * <PubmedArticle> left matched records silently unread. */
const RECORD_BLOCK_RE = /<(PubmedArticle|PubmedBookArticle)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi;

export function parseEfetchXml(xml: string): Study[] {
  const blocks = xml.match(RECORD_BLOCK_RE) ?? [];
  const studies: Study[] = [];
  for (const block of blocks) {
    const study = parseArticle(block);
    if (study) studies.push(study);
  }
  return studies;
}

/** Fetches `pmids` in EFETCH_CHUNK-sized requests, sequentially, and concatenates the parsed
 * records in request order. Each chunk takes one rate-limit token. */
export async function efetch(pmids: string[], opts: PubmedRetrieveOptions): Promise<Study[]> {
  if (pmids.length === 0) return [];
  const baseUrl = opts.config.baseUrl ?? DEFAULT_BASE_URL;
  const studies: Study[] = [];
  for (let start = 0; start < pmids.length; start += EFETCH_CHUNK) {
    const chunk = pmids.slice(start, start + EFETCH_CHUNK);
    const params = buildParams(opts.config, {
      db: "pubmed",
      rettype: "abstract",
      retmode: "xml",
      id: chunk.join(","),
    });
    await opts.rateLimit?.acquire();
    const res = await opts.http.get(`${baseUrl}/efetch.fcgi?${params.toString()}`, {
      headers: { "User-Agent": userAgent(opts.config) },
    });
    studies.push(...parseEfetchXml(await res.text()));
  }
  return studies;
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
