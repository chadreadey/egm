// ClinicalTrials.gov API v2 retrieval. docs/01-architecture/retrieval-layer.md, backlog EGM-5.
//
// The `abstract` composed here is the ONLY text the screening stage ever sees for a registry
// record: stages/screen.ts sends the model `{id, title, abstract, year}` and nothing else. So
// this composition is load-bearing for the screening contract in
// docs/01-architecture/prompt-contracts-v2.md, whose five observations all ask the same question
// — what does the abstract say?
//
// Until this was fixed the answer was "Recruitment status: COMPLETED" and nothing more. A real
// 57-candidate run left 20 registry records with no readable content, and that produced two
// distinct failure modes. The benign one: `drug_role unclear` / `evidence_type unclear` parking
// registry records in the review tray, which is at least the sheet behaving correctly (row S-07
// routes an unreadable field to review). The dangerous one: NCT01669304 came back labelled
// `comparator` + `trial_randomized` with no hedging at all, inferred from its TITLE, because the
// title was the only text in the record. `unclear` is the contract's uncertainty channel and it
// cannot fire on a field the model never saw — it saw a title and answered from it. An
// observation contract (ADR-003) only holds when the record actually carries the facts the
// observations are about.
//
// Each field below is here because it feeds a specific screening observation:
//
//   descriptionModule.briefSummary        the substance; the closest thing a registry record has
//                                         to an abstract
//   conditionsModule.conditions           what is being treated
//   armsInterventionsModule.interventions `drug_role` — whether the molecule is the intervention,
//                                         a comparator, or one arm of many. This is precisely the
//                                         field that was being guessed from titles.
//   designModule                          `evidence_type` — allocation RANDOMIZED vs
//                                         NON_RANDOMIZED vs a single-arm design is the
//                                         trial_randomized / trial_nonrandomized distinction,
//                                         and it is also classification sheet row C-01
//                                         ("randomized allocation anywhere"). Study type, phase,
//                                         masking and enrollment come along because they are in
//                                         the same module and they separate a phase 1 PK study
//                                         from a pivotal trial.
//   statusModule.overallStatus            `results` — a NOT_YET_RECRUITING record cannot have
//                                         reported results. Kept, not replaced: it was the one
//                                         genuinely useful thing the old one-liner carried.
//
// Bounded on purpose. This text is spliced into a batch of 12 records (stages/screen.ts) and the
// whole request has to fit the provider's per-request cap. An oversized batch comes back 413,
// which screen.ts handles by splitting the batch and re-asking, but that is a recovery path and
// not a budget: see llm/budget.ts, and ADR-019 on the Groq free tier's 8,000 tokens/minute.
// Registry brief summaries run to several thousand characters, so BRIEF_SUMMARY_MAX_CHARS holds
// one record's contribution to roughly the size of a PubMed abstract — the input profile the
// batch size was chosen against in the first place.
import type { Study } from "@egm/shared";
import { RetrievalError } from "./errors";
import type { HttpClient } from "./http";
import type { RateLimiter } from "./rateLimit";
import { DEFAULT_RETRIEVAL_CAP } from "./cap";

export interface CtgovConfig {
  baseUrl?: string;
}

export interface CtgovRetrieveOptions {
  http: HttpClient;
  config?: CtgovConfig;
  rateLimit?: RateLimiter;
  /** Per-query ceiling on records fetched across pages (EGM-37). Default DEFAULT_RETRIEVAL_CAP. */
  cap?: number;
}

const DEFAULT_BASE_URL = "https://clinicaltrials.gov/api/v2";
/** The v2 API's `pageSize` ceiling. Larger values are clamped silently, not rejected — which is
 * why retrieveCtgov keeps following `nextPageToken` rather than trusting one request. */
const CTGOV_PAGE_SIZE_MAX = 1000;
/** The literal `sort` value sent. "@relevance" is the API's query-relevance sort; without a sort
 * the API returns studies in no order at all ("for a performance reason", per its spec). Exported
 * so the cache can key on the same string (cache.ts). */
export const CTGOV_SORT = "@relevance";

/** Cap on the free-text brief summary: ~250 words, deliberately in the range of a PubMed abstract
 * (see the header note on batch budget). Applied to the summary alone, not to the whole composed
 * abstract, because the structured `Label: value` lines are short, bounded by the registry's own
 * enums, and are the fields the screening contract actually needs — capping them to make room for
 * prose would trade the answer for the narrative. */
const BRIEF_SUMMARY_MAX_CHARS = 1500;

interface CtgovIntervention {
  /** Registry enum: DRUG, BIOLOGICAL, DEVICE, PROCEDURE, OTHER, ... */
  type?: string;
  name?: string;
}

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
    descriptionModule?: {
      briefSummary?: string;
    };
    conditionsModule?: {
      conditions?: string[];
    };
    armsInterventionsModule?: {
      interventions?: CtgovIntervention[];
    };
    designModule?: {
      studyType?: string;
      phases?: string[];
      designInfo?: {
        allocation?: string;
        interventionModel?: string;
        maskingInfo?: { masking?: string };
      };
      enrollmentInfo?: { count?: number; type?: string };
    };
  };
}

type CtgovProtocolSection = NonNullable<CtgovStudyJson["protocolSection"]>;

interface CtgovResponse {
  studies?: CtgovStudyJson[];
  totalCount?: number;
  nextPageToken?: string;
}

function parseYear(dateStr: string | undefined): number | undefined {
  if (!dateStr) return undefined;
  const match = /\d{4}/.exec(dateStr);
  return match ? Number(match[0]) : undefined;
}

/** Appends `Label: value`, and only when the value has content. Every module and every field on a
 * v2 record is optional, so absence is the normal case rather than the error case. A rendered
 * "Phase: undefined" or a bare "Phase:" would be worse than silence: the screening prompt asks
 * what the record says, and an empty label reads as a stated fact about the trial. */
function pushLine(lines: string[], label: string, value: string | undefined): void {
  const trimmed = value?.trim();
  if (trimmed) lines.push(`${label}: ${trimmed}`);
}

/** Joins a registry string array into one line, dropping empty entries. Returns undefined — not
 * "" — for an array that is absent or contributes nothing, so pushLine omits the label. */
function joinList(values: readonly (string | undefined)[] | undefined): string | undefined {
  if (!values) return undefined;
  const cleaned = values.map((v) => v?.trim()).filter((v): v is string => v !== undefined && v.length > 0);
  return cleaned.length > 0 ? cleaned.join("; ") : undefined;
}

/** Renders interventions as `TYPE: name`, which is the pairing `drug_role` turns on: the screener
 * has to tell "DRUG: Ustekinumab" as the thing under study from "DRUG: Adalimumab" sitting beside
 * it as the active control. An entry with no name is dropped rather than rendered as a bare type —
 * "DRUG" alone names no molecule and so answers nothing. */
function formatInterventions(interventions: readonly CtgovIntervention[] | undefined): string | undefined {
  if (!interventions) return undefined;
  const parts = interventions.map((iv) => {
    const name = iv.name?.trim();
    if (!name) return undefined;
    const type = iv.type?.trim();
    return type ? `${type}: ${name}` : name;
  });
  return joinList(parts);
}

/** Renders enrollment as `312 (ACTUAL)`. The ACTUAL/ESTIMATED qualifier is not decoration: an
 * ESTIMATED count on a completed trial is a registration that was never updated, which is a
 * signal about `results` rather than about size. A non-finite count is treated as absent. */
function formatEnrollment(info: { count?: number; type?: string } | undefined): string | undefined {
  const count = info?.count;
  if (count === undefined || !Number.isFinite(count)) return undefined;
  const type = info?.type?.trim();
  return type ? `${count} (${type})` : String(count);
}

/** Collapses registry whitespace — summaries arrive hard-wrapped with tabs and blank lines, which
 * would otherwise spend the batch's budget on layout — and caps the result at a word boundary.
 * The cut is marked: an unmarked truncation ends mid-sentence, and a screener reading a summary
 * that stops before the endpoints were described cannot tell "the trial does not say" from "the
 * text was cut here", which is exactly the confusion that produced the confident guess above. */
function capSummary(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= BRIEF_SUMMARY_MAX_CHARS) return collapsed;
  const cut = collapsed.slice(0, BRIEF_SUMMARY_MAX_CHARS);
  const lastSpace = cut.lastIndexOf(" ");
  // Only honour the word boundary when it is near the cap; a summary with no spaces in its last
  // fifth (a long identifier, a URL) would otherwise lose a fifth of its text to the search.
  const body = lastSpace > BRIEF_SUMMARY_MAX_CHARS * 0.8 ? cut.slice(0, lastSpace) : cut;
  return `${body.trimEnd()} [truncated]`;
}

/** Composes the screening-facing text for one registry record: one `Label: value` line per field,
 * missing fields omitted entirely.
 *
 * The order is fixed rather than "whatever happened to be present", for two reasons. Records read
 * the same way as each other, which is what lets one prompt sentence describe all twelve in a
 * batch; and the free-text summary goes last, so the one capped field is the tail of the record
 * instead of pushing the structured design fields — the ones `evidence_type` and `drug_role`
 * actually need — out of the model's view.
 *
 * Returns undefined when the record carries nothing at all, so `abstract` stays absent rather
 * than becoming "". screenSheet row S-07 routes an unreadable field to review, and that is the
 * correct outcome for a genuinely empty record; an empty string would instead present as text the
 * model read and found uninformative. */
function composeAbstract(protocol: CtgovProtocolSection): string | undefined {
  const design = protocol.designModule;
  const lines: string[] = [];
  pushLine(lines, "Study type", design?.studyType);
  pushLine(lines, "Phase", joinList(design?.phases));
  pushLine(lines, "Allocation", design?.designInfo?.allocation);
  pushLine(lines, "Intervention model", design?.designInfo?.interventionModel);
  pushLine(lines, "Masking", design?.designInfo?.maskingInfo?.masking);
  pushLine(lines, "Enrollment", formatEnrollment(design?.enrollmentInfo));
  pushLine(lines, "Conditions", joinList(protocol.conditionsModule?.conditions));
  pushLine(lines, "Interventions", formatInterventions(protocol.armsInterventionsModule?.interventions));
  pushLine(lines, "Recruitment status", protocol.statusModule?.overallStatus);
  const summary = protocol.descriptionModule?.briefSummary?.trim();
  if (summary) pushLine(lines, "Brief summary", capSummary(summary));
  return lines.length > 0 ? lines.join("\n") : undefined;
}

function normalizeStudy(raw: CtgovStudyJson): Study | undefined {
  const protocol = raw.protocolSection;
  const nctId = protocol?.identificationModule?.nctId;
  if (!protocol || !nctId) return undefined;
  const title =
    protocol.identificationModule?.briefTitle ?? protocol.identificationModule?.officialTitle ?? "(no title)";
  const year = parseYear(protocol.statusModule?.startDateStruct?.date);
  const abstract = composeAbstract(protocol);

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

/** Runs one ClinicalTrials.gov v2 /studies search for one query string, following
 * `nextPageToken` until `cap` records are in hand or the server runs out. `hit_count` is the
 * API's `totalCount`, which it returns on the first page only and only when asked
 * (`countTotal=true`); a first page without it is a parse_error, never a guess from the page —
 * guessing is how the panel came to show "20" for a 290-trial query. */
export async function retrieveCtgov(query: string, opts: CtgovRetrieveOptions): Promise<CtgovRetrieveResult> {
  const baseUrl = opts.config?.baseUrl ?? DEFAULT_BASE_URL;
  const cap = opts.cap ?? DEFAULT_RETRIEVAL_CAP;
  const studies: Study[] = [];
  let hit_count: number | undefined;
  let pageToken: string | undefined;

  while (studies.length < cap) {
    // No `fields` mask, deliberately. The v2 /studies endpoint returns the full protocolSection when
    // `fields` is omitted, and narrowing it is what would break composeAbstract: a mask is a second
    // place that has to list descriptionModule, conditionsModule, armsInterventionsModule and
    // designModule, and the failure when it does not is silent — the request still succeeds, the
    // modules are simply absent, and every registry record quietly reverts to a status line. That
    // is the defect this file was rewritten to fix. If response size ever forces a mask, it belongs
    // next to composeAbstract's field list, with a test that a masked response still composes.
    const params = new URLSearchParams({
      "query.term": query,
      pageSize: String(Math.min(cap - studies.length, CTGOV_PAGE_SIZE_MAX)),
      sort: CTGOV_SORT,
      format: "json",
      ...(pageToken === undefined ? { countTotal: "true" } : { pageToken }),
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
    if (hit_count === undefined) {
      if (typeof body.totalCount !== "number") {
        throw new RetrievalError("parse_error", "ClinicalTrials.gov response has no totalCount (countTotal=true was requested)");
      }
      hit_count = body.totalCount;
    }
    const rawStudies = body.studies ?? [];
    for (const raw of rawStudies) {
      const study = normalizeStudy(raw);
      if (study) studies.push(study);
    }
    if (body.nextPageToken === undefined || rawStudies.length === 0) break;
    pageToken = body.nextPageToken;
  }

  return { studies: studies.slice(0, cap), hit_count: hit_count ?? 0 };
}
