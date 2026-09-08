// RxNorm REST client (https://rxnav.nlm.nih.gov/REST/) — brand/ingredient lookup feeding
// drug synonym expansion (EGM-7, docs/01-architecture/retrieval-layer.md "Synonym expansion").
//
// Deliberately self-contained: this unit (synonym expansion) is being built concurrently with
// packages/pipeline/src/retrieval/, so it does NOT import that module's http client. The retry
// helper below is a small, local subset of the same idea (timeout + jittered backoff on
// 429/5xx) — simple on purpose, not a shared abstraction.
//
// Tests must never hit the real network: `fetch` is always injectable via RxNormOptions.

export type RxNormFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface RxNormOptions {
  /** Injectable for tests — must never hit the real network in test suites. */
  fetch?: RxNormFetch;
  timeoutMs?: number;
  retries?: number;
  /** Injectable sleep so backoff never actually delays tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable jitter source in [0, 1) so backoff delays are deterministic in tests. */
  random?: () => number;
}

export interface RelatedNames {
  brands: string[];
  ingredients: string[];
}

const BASE_URL = "https://rxnav.nlm.nih.gov/REST";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRIES = 3;
const BASE_BACKOFF_MS = 250;

// -- RxNorm response shapes (partial — only the fields we read) -------------------------------

interface RxcuiJsonResponse {
  idGroup?: {
    name?: string;
    rxnormId?: string[];
  };
}

interface ConceptProperty {
  rxcui: string;
  name: string;
  tty: string;
}

interface RelatedJsonResponse {
  relatedGroup?: {
    rxcui?: string;
    conceptGroup?: Array<{
      tty?: string;
      conceptProperties?: ConceptProperty[];
    }>;
  };
}

async function fetchWithRetry(url: string, opts: RxNormOptions): Promise<Response> {
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = opts.retries ?? DEFAULT_RETRIES;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = opts.random ?? Math.random;

  let attempt = 0;
  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(url, { signal: controller.signal });
    } catch (err) {
      clearTimeout(timer);
      if (controller.signal.aborted) {
        throw new Error(`RxNorm request to ${url} timed out after ${timeoutMs}ms`);
      }
      throw err;
    }
    clearTimeout(timer);

    if (res.ok) {
      return res;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      attempt += 1;
      const backoff = BASE_BACKOFF_MS * 2 ** (attempt - 1);
      const jitter = backoff * random();
      await sleep(backoff + jitter);
      continue;
    }
    throw new Error(`RxNorm request to ${url} responded ${res.status}`);
  }
}

/** Resolve a drug name (brand, generic, or suffixed generic) to its RxNorm concept id (RXCUI). */
export async function findRxcui(name: string, opts: RxNormOptions = {}): Promise<string | null> {
  const url = `${BASE_URL}/rxcui.json?name=${encodeURIComponent(name)}&search=2`;
  const res = await fetchWithRetry(url, opts);
  const body = (await res.json()) as RxcuiJsonResponse;
  const id = body.idGroup?.rxnormId?.[0];
  return id ?? null;
}

/** Brand names (tty=BN) and ingredient names (tty=IN) related to a given RXCUI. */
export async function relatedNames(rxcui: string, opts: RxNormOptions = {}): Promise<RelatedNames> {
  const url = `${BASE_URL}/rxcui/${encodeURIComponent(rxcui)}/related.json?tty=BN+IN`;
  const res = await fetchWithRetry(url, opts);
  const body = (await res.json()) as RelatedJsonResponse;

  const brands: string[] = [];
  const ingredients: string[] = [];
  for (const group of body.relatedGroup?.conceptGroup ?? []) {
    for (const prop of group.conceptProperties ?? []) {
      if (group.tty === "BN") {
        brands.push(prop.name);
      } else if (group.tty === "IN") {
        ingredients.push(prop.name);
      }
    }
  }
  return { brands, ingredients };
}
