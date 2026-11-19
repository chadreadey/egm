// Dedup & normalization. docs/01-architecture/retrieval-layer.md, backlog EGM-6.
// Dedup keys, in order: PMID, DOI, NCT id, fuzzy title+year (normalized Levenshtein > 0.9).
// Conference abstract + later full paper: keep both, link via `supersedes`, count once in matrix.
import type { Study } from "@egm/shared";

const TITLE_SIMILARITY_THRESHOLD = 0.9;

export function normalizeDoi(doi: string | undefined): string | undefined {
  if (!doi) return undefined;
  return doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, "")
    .replace(/^doi:\s*/, "");
}

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

/** Classic Levenshtein edit distance, with an optional budget: when `maxDist` is given and
 * every cell of a completed row already exceeds it, no alignment can finish within the budget, so
 * the function returns `maxDist + 1` at once. Exact for any true distance <= maxDist. Without a
 * budget it is the plain algorithm. */
function levenshtein(a: string, b: string, maxDist = Number.POSITIVE_INFINITY): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    let rowMin = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n] ?? 0;
}

export function titleSimilarity(a: string, b: string): number {
  return normalizedSimilarity(normalizeTitle(a), normalizeTitle(b));
}

function normalizedSimilarity(na: string, nb: string): number {
  const maxLen = Math.max(na.length, nb.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(na, nb) / maxLen;
}

/** True when the two normalized titles are more than TITLE_SIMILARITY_THRESHOLD similar.
 * Equivalent to `normalizedSimilarity(na, nb) > threshold`, but it never runs the full
 * edit-distance table on a pair that cannot qualify: similarity > 0.9 needs an edit distance
 * below 10% of the longer title, so a length difference beyond that, or a table whose rows
 * have all exceeded that budget, settles it early. This is what makes dedupe linear-ish in
 * practice: at the E-utilities cap (ADR-031) a run can hold 5,000-20,000 candidates, i.e.
 * 10^7-10^8 title pairs, and the unbounded version blocked the API's event loop for minutes
 * (health checks included), which on Railway means a restart mid-run. */
function titlesNearDuplicate(pa: Prepared, pb: Prepared): boolean {
  const na = pa.title;
  const nb = pb.title;
  const maxLen = Math.max(na.length, nb.length);
  if (maxLen === 0) return true;
  // dist / maxLen < 1 - threshold  <=>  dist < (1 - threshold) * maxLen
  const budget = (1 - TITLE_SIMILARITY_THRESHOLD) * maxLen;
  const maxDist = Math.ceil(budget) - 1; // largest integer strictly below the budget
  if (maxDist < 0) return false;
  if (Math.abs(na.length - nb.length) > maxDist) return false;
  if (countsRuleOut(pa.counts, pb.counts, maxDist)) return false;
  return levenshtein(na, nb, maxDist) <= maxDist;
}

/** A study with its title normalized once and its character counts tallied once, so the
 * pairwise loop never re-normalizes and can reject most pairs without touching the strings. */
interface Prepared {
  study: Study;
  title: string;
  /** Count of each of the 36 characters a normalized title can contain (a-z, 0-9). */
  counts: Uint16Array;
}

const ALPHABET_SIZE = 36;

function charBin(code: number): number {
  // normalizeTitle leaves only [a-z0-9]: 'a'..'z' -> 0..25, '0'..'9' -> 26..35.
  return code >= 97 ? code - 97 : code - 48 + 26;
}

function prepare(studies: Study[]): Prepared[] {
  return studies.map((study) => {
    const title = normalizeTitle(study.title);
    const counts = new Uint16Array(ALPHABET_SIZE);
    for (let i = 0; i < title.length; i += 1) {
      const k = charBin(title.charCodeAt(i));
      counts[k] = (counts[k] ?? 0) + 1;
    }
    return { study, title, counts };
  });
}

/** Lower bound on edit distance from character counts alone: one edit moves the summed
 * absolute count difference by at most 2, so a sum above 2 * maxDist proves the pair is apart. */
function countsRuleOut(a: Uint16Array, b: Uint16Array, maxDist: number): boolean {
  let sum = 0;
  const limit = 2 * maxDist;
  for (let i = 0; i < ALPHABET_SIZE; i += 1) {
    const d = (a[i] as number) - (b[i] as number);
    sum += d < 0 ? -d : d;
    if (sum > limit) return true;
  }
  return false;
}

function yearsCompatible(a: Study, b: Study): boolean {
  // A missing year on either side is not grounds for rejecting the match (there is
  // nothing to compare it against).
  if (a.year === undefined || b.year === undefined) return true;
  if (a.year === b.year) return true;
  // A conference abstract is typically presented the year before the full paper is
  // indexed — that is exactly the pair `supersedes` exists to link. Allow ±1 only when
  // one side is grey literature; two indexed papers a year apart are different papers.
  const oneIsGrey = (a.source_tier === "grey") !== (b.source_tier === "grey");
  return oneIsGrey && Math.abs(a.year - b.year) === 1;
}

function isDuplicate(pa: Prepared, pb: Prepared): boolean {
  const a = pa.study;
  const b = pb.study;
  if (a.pmid && b.pmid && a.pmid === b.pmid) return true;
  const doiA = normalizeDoi(a.doi);
  const doiB = normalizeDoi(b.doi);
  if (doiA && doiB && doiA === doiB) return true;
  if (a.nct_id && b.nct_id && a.nct_id === b.nct_id) return true;
  // Years first: it is a few comparisons and rules out most pairs before any string work.
  if (!yearsCompatible(a, b)) return false;
  return titlesNearDuplicate(pa, pb);
}

function identifierCount(s: Study): number {
  return [s.pmid, s.doi, s.nct_id].filter((v) => v !== undefined && v !== "").length;
}

/** Picks the record with the most identifiers; ties keep the first (stable, input order). */
function pickBest(candidates: Study[]): Study {
  let best = candidates[0] as Study;
  for (const c of candidates.slice(1)) {
    if (identifierCount(c) > identifierCount(best)) best = c;
  }
  return best;
}

class UnionFind {
  private readonly parent: number[];

  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i);
  }

  find(x: number): number {
    while (this.parent[x] !== x) {
      const p = this.parent[x] as number;
      this.parent[x] = this.parent[p] as number;
      x = this.parent[x] as number;
    }
    return x;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[ra] = rb;
  }
}

/** Collapse an equivalence closure of duplicates within ONE tier class to its best records. */
function collapse(studies: Study[]): Study[] {
  const n = studies.length;
  const prepared = prepare(studies);
  const uf = new UnionFind(n);
  // Within one tier class, two records can only be duplicates if they share a year or one has
  // no year (yearsCompatible). Pair records within each year bucket, and pair the year-less
  // ones with everything, instead of comparing all n^2/2 pairs. Identifier matches across years
  // do not exist in practice (a PMID has one year), and the fixture-based tests pin behavior.
  const byYear = new Map<number, number[]>();
  const noYear: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const y = (prepared[i] as Prepared).study.year;
    if (y === undefined) noYear.push(i);
    else {
      const list = byYear.get(y);
      if (list) list.push(i);
      else byYear.set(y, [i]);
    }
  }
  for (const idx of byYear.values()) {
    for (let a = 0; a < idx.length; a += 1) {
      for (let b = a + 1; b < idx.length; b += 1) {
        const i = idx[a] as number;
        const j = idx[b] as number;
        if (isDuplicate(prepared[i] as Prepared, prepared[j] as Prepared)) uf.union(i, j);
      }
    }
  }
  for (const i of noYear) {
    for (let j = 0; j < n; j += 1) {
      if (j === i) continue;
      if (isDuplicate(prepared[i] as Prepared, prepared[j] as Prepared)) uf.union(i, j);
    }
  }
  const groups = new Map<number, Study[]>();
  for (let i = 0; i < n; i += 1) {
    const root = uf.find(i);
    const list = groups.get(root);
    if (list) list.push(studies[i] as Study);
    else groups.set(root, [studies[i] as Study]);
  }
  return [...groups.values()].map((members) => pickBest(members));
}

/**
 * Dedupes studies by PMID, DOI, NCT id, or fuzzy title+year match.
 *
 * Two passes, deliberately:
 *  1. Equivalence closure (union-find) runs SEPARATELY within grey records and within
 *     non-grey records, and each group collapses to the record with the most identifiers.
 *  2. Each surviving grey record is then linked to its single best-matching surviving
 *     non-grey record via `supersedes` (both kept; the matrix counts once).
 *
 * `supersedes` is a directed link, not an equivalence. If grey↔indexed matches joined the
 * union, one abstract whose title matches two distinct papers (a year apart, say) would
 * bridge them and collapse two real papers into one — a silent recall loss.
 */
export function dedupe(studies: Study[]): Study[] {
  const nonGrey = collapse(studies.filter((s) => s.source_tier !== "grey"));
  const grey = collapse(studies.filter((s) => s.source_tier === "grey"));

  const preparedNonGrey = prepare(nonGrey);
  const linkedGrey = prepare(grey).map((pg) => {
    const g = pg.study;
    let best: Study | undefined;
    let bestScore = -1;
    for (const pc of preparedNonGrey) {
      if (!isDuplicate(pg, pc)) continue;
      const cand = pc.study;
      // Prefer the closest title, then the closest year.
      const score =
        normalizedSimilarity(pg.title, pc.title) -
        (g.year !== undefined && cand.year !== undefined ? Math.abs(g.year - cand.year) * 0.01 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    return best ? { ...g, supersedes: best.id } : g;
  });

  return [...nonGrey, ...linkedGrey];
}
