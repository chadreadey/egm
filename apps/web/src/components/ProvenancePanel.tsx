import { retrievalCoverage, type ExecutedQuery } from "@egm/shared";

/**
 * One excluded candidate. `Study` itself carries `screen.reason` per record (ADR-003 /
 * data-model.md); this is that same data, already filtered to exclusions, handed down
 * as a prop rather than re-derived here so this component stays a pure view.
 */
export interface Exclusion {
  study_id: string;
  title: string;
  reason: string;
}

export interface ProvenancePanelProps {
  queries: ExecutedQuery[];
  exclusions: Exclusion[];
}

/**
 * "Here are the exact searches I ran" — demo-critical, not an inspector's detail
 * (frontend.md "Demo ordering (C2)"). "Why is this cell empty" must be answerable
 * entirely from this panel (EGM-11) — including "because the run stopped fetching at the
 * retrieval cap" and "because matched records could not be read", which are different causes
 * and are named separately (EGM-37; FM-1 guard, FM-7 rule). Both come from `retrievalCoverage`.
 */
export function ProvenancePanel({ queries, exclusions }: ProvenancePanelProps) {
  const coverage = queries.map(retrievalCoverage);
  const cappedCount = coverage.filter((c) => c.capped).length;
  const unreadTotal = coverage.reduce((n, c) => n + c.unread, 0);
  return (
    <section aria-label="Provenance" className="font-sans text-sm text-ink">
      <h2 className="font-serif text-[15px] font-semibold mb-2">Provenance</h2>

      <h3 className="text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">Queries executed</h3>
      <table className="w-full border-collapse text-xs mb-4">
        <thead>
          <tr>
            <th scope="col" className="text-left text-[10px] uppercase tracking-[.07em] text-muted border-b border-ink py-1.5 px-2">
              Source
            </th>
            <th scope="col" className="text-left text-[10px] uppercase tracking-[.07em] text-muted border-b border-ink py-1.5 px-2">
              Query
            </th>
            <th scope="col" className="text-[10px] uppercase tracking-[.07em] text-muted border-b border-ink py-1.5 px-2 text-right">
              Matched
            </th>
            <th scope="col" className="text-[10px] uppercase tracking-[.07em] text-muted border-b border-ink py-1.5 px-2 text-right">
              Fetched
            </th>
          </tr>
        </thead>
        <tbody>
          {queries.map((q, i) => (
            <tr key={`${q.source}-${q.query_string}`}>
              <td className="border-b border-line py-1.5 px-2 text-ink-2 align-top">{q.source}</td>
              <td className="border-b border-line py-1.5 px-2 text-ink-2 align-top font-mono text-[11px] whitespace-pre-wrap">
                {q.query_string}
              </td>
              <td className="border-b border-line py-1.5 px-2 text-ink-2 align-top text-right font-mono">{q.hit_count}</td>
              <td className="border-b border-line py-1.5 px-2 text-ink-2 align-top text-right font-mono whitespace-nowrap">
                {q.fetched_count ?? "—"}
                {coverage[i]!.capped && (
                  <span className="ml-1 font-sans text-[10px] uppercase tracking-wide text-gap" title={`Retrieval cap ${q.cap ?? ""}`.trim()}>
                    capped
                  </span>
                )}
                {coverage[i]!.unread > 0 && (
                  <span className="ml-1 font-sans text-[10px] uppercase tracking-wide text-gap">
                    {coverage[i]!.unread} not read
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {cappedCount > 0 && (
        <p className="font-sans text-xs text-gap mb-2" role="note">
          {cappedCount} of {queries.length} {queries.length === 1 ? "query" : "queries"} hit the retrieval cap. Studies beyond the cap
          were not screened — cells they would fill may be reported as gaps.
        </p>
      )}
      {unreadTotal > 0 && (
        <p className="font-sans text-xs text-gap mb-2" role="note">
          {unreadTotal} matched {unreadTotal === 1 ? "record" : "records"} could not be read from the source and{" "}
          {unreadTotal === 1 ? "was" : "were"} not screened — cells {unreadTotal === 1 ? "it" : "they"} would fill may be reported
          as gaps.
        </p>
      )}

      <p className="font-sans text-xs text-ink-2 mb-1">
        {exclusions.length === 0
          ? "No candidates were excluded at screening."
          : `${exclusions.length} candidate${exclusions.length === 1 ? "" : "s"} excluded at screening.`}
      </p>
      {exclusions.length > 0 && (
        <ul className="text-xs space-y-1">
          {exclusions.map((ex) => (
            <li key={ex.study_id} className="flex gap-2">
              <span className="font-mono text-muted">{ex.study_id}</span>
              <span className="flex-1">{ex.title}</span>
              <span className="text-gap">{ex.reason}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
