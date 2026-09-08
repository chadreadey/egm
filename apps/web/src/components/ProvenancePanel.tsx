import type { ExecutedQuery } from "@egm/shared";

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
 * entirely from this panel (EGM-11).
 */
export function ProvenancePanel({ queries, exclusions }: ProvenancePanelProps) {
  return (
    <section aria-label="Provenance" className="font-sans text-sm text-ink">
      <h2 className="font-serif text-lg mb-2">Provenance</h2>

      <h3 className="font-sans text-xs uppercase tracking-wide text-ink/60 mb-1">Queries executed</h3>
      <table className="w-full border-collapse text-xs mb-4">
        <thead>
          <tr>
            <th scope="col" className="text-left p-1 border-b border-line">
              Source
            </th>
            <th scope="col" className="text-left p-1 border-b border-line">
              Query
            </th>
            <th scope="col" className="text-right p-1 border-b border-line">
              Hits
            </th>
          </tr>
        </thead>
        <tbody>
          {queries.map((q) => (
            <tr key={`${q.source}-${q.query_string}`}>
              <td className="p-1 border-b border-line align-top">{q.source}</td>
              <td className="p-1 border-b border-line align-top font-mono text-[11px] whitespace-pre-wrap">
                {q.query_string}
              </td>
              <td className="p-1 border-b border-line align-top text-right font-mono">{q.hit_count}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="font-sans text-xs text-ink/70 mb-1">
        {exclusions.length === 0
          ? "No candidates were excluded at screening."
          : `${exclusions.length} candidate${exclusions.length === 1 ? "" : "s"} excluded at screening.`}
      </p>
      {exclusions.length > 0 && (
        <ul className="text-xs space-y-1">
          {exclusions.map((ex) => (
            <li key={ex.study_id} className="flex gap-2">
              <span className="font-mono text-ink/50">{ex.study_id}</span>
              <span className="flex-1">{ex.title}</span>
              <span className="text-amber">{ex.reason}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
