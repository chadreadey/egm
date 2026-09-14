// Small shared helpers for the LLM stages (screen/classify/synthesize/research-agenda).
// Deliberately tiny and dependency-free — no need to reach for a framework (ADR-017 spirit).

/** Splits `items` into consecutive chunks of at most `size`. `size` must be > 0. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (size <= 0) throw new RangeError("chunk: size must be > 0");
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/** Splits `items` into two roughly-equal halves (the first half gets the extra item on an odd
 * count). Used by screen.ts/classify.ts to recursively shrink a batch that came back
 * `requestTooLarge` (HTTP 413) — see callStructured.ts. Given fewer than 2 items, returns
 * `[items, []]` unchanged rather than throwing; callers must not call this on a batch of 1 (that
 * case is a terminal quarantine, not something to split further). */
export function splitInHalf<T>(items: readonly T[]): [T[], T[]] {
  if (items.length < 2) return [items.slice(), []];
  const mid = Math.ceil(items.length / 2);
  return [items.slice(0, mid), items.slice(mid)];
}

/**
 * Runs `worker` over every item in `items`, at most `concurrency` in flight at once, and
 * returns results in the same order as `items` (order of completion does not matter — each
 * result is written to its own slot). Used so a batch of studies (screen/classify) or a list of
 * qualifying studies (research-agenda) can be processed concurrently under a bound, per
 * ADR-018 ("Batches within a stage run concurrently under a rate-limit bound").
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length) as R[];
  let cursor = 0;

  async function runOne(): Promise<void> {
    for (;;) {
      const i = cursor;
      cursor += 1;
      if (i >= items.length) return;
      results[i] = await worker(items[i] as T, i);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => runOne()));
  return results;
}

/** Splices a batch's JSON into a rendered prompt template at `{{studies}}`.
 *
 * Uses a function replacer on purpose: with a string replacement, `String.prototype.replace`
 * interprets `$'`, `` $` ``, `$&` and `$$` inside the replacement, so an abstract containing
 * "US$'000" corrupted the JSON and echoed the prompt head into the batch (prompt audit, 2026-09-14).
 */
export function renderStudiesInto(templateText: string, studiesJson: string): string {
  return templateText.replace("{{studies}}", () => studiesJson);
}
