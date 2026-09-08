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

/** Classic Levenshtein edit distance. */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n] ?? 0;
}

export function titleSimilarity(a: string, b: string): number {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  const maxLen = Math.max(na.length, nb.length);
  if (maxLen === 0) return 1;
  const dist = levenshtein(na, nb);
  return 1 - dist / maxLen;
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

function isDuplicate(a: Study, b: Study): boolean {
  if (a.pmid && b.pmid && a.pmid === b.pmid) return true;
  const doiA = normalizeDoi(a.doi);
  const doiB = normalizeDoi(b.doi);
  if (doiA && doiB && doiA === doiB) return true;
  if (a.nct_id && b.nct_id && a.nct_id === b.nct_id) return true;
  if (titleSimilarity(a.title, b.title) > TITLE_SIMILARITY_THRESHOLD && yearsCompatible(a, b)) return true;
  return false;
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
  const uf = new UnionFind(n);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (isDuplicate(studies[i] as Study, studies[j] as Study)) uf.union(i, j);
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

  const linkedGrey = grey.map((g) => {
    let best: Study | undefined;
    let bestScore = -1;
    for (const cand of nonGrey) {
      if (!isDuplicate(g, cand)) continue;
      // Prefer the closest title, then the closest year.
      const score =
        titleSimilarity(g.title, cand.title) -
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
