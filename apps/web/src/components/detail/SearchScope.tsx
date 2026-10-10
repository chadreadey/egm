import type { ExecutedQuery } from "@egm/shared";

export interface SearchScopeProps {
  queries: ExecutedQuery[];
  tentativeCount: number;
  quarantinedCount: number;
}

export function SearchScope({ queries, tentativeCount, quarantinedCount }: SearchScopeProps) {
  return (
    <section aria-labelledby="detail-scope" className="mb-4">
      <div className="flex items-baseline gap-2 mb-1">
        <h3 id="detail-scope" className="font-sans text-[10px] uppercase tracking-[.08em] text-muted font-semibold">Search scope</h3>
        <span className="font-mono text-[10px] text-muted">run-wide</span>
      </div>
      <ul className="font-mono text-[11px] text-ink-2">
        {queries.map((q, i) => {
          const text = `${q.source} · ${q.query_string}`;
          return (
            <li key={i} className="flex gap-2 justify-between">
              <span className="truncate" title={text}>{text}</span>
              <span className="shrink-0">{q.hit_count}</span>
            </li>
          );
        })}
      </ul>
      <p className="font-sans text-[12px] text-ink-2 mt-1.5">
        {`${tentativeCount} needs-review ${tentativeCount === 1 ? "study was" : "studies were"} tentatively classified here.`}
      </p>
      <p className="font-sans text-[12px] text-ink-2">
        {`${quarantinedCount} ${quarantinedCount === 1 ? "batch" : "batches"} quarantined in this run.`}
      </p>
      <p className="font-sans text-[12px] text-ink-2 italic mt-1.5">
        Absence here means none of these searches returned a classifiable study, not that none exists.
      </p>
    </section>
  );
}
