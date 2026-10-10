import type { Study } from "@egm/shared";

export interface NeedsReviewTrayProps {
  studies: Study[];
}

/**
 * Studies parked for human review (`needs_review: true`), with their `review_reason` —
 * low confidence, an inapplicable row, or a quarantined batch. EGM-11 AC: the count is
 * visible whenever it's nonzero.
 */
export function NeedsReviewTray({ studies }: NeedsReviewTrayProps) {
  const flagged = studies.filter((s) => s.needs_review);

  return (
    <section id="needs-review-tray" aria-label="Needs review" className="font-sans text-sm text-ink">
      <h2 className="font-serif text-[15px] font-semibold mb-2">
        Needs review{flagged.length > 0 && <span className="font-mono text-sm text-gap ml-2">({flagged.length})</span>}
      </h2>
      {flagged.length === 0 ? (
        <p className="text-xs text-muted">No studies are flagged for review.</p>
      ) : (
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th scope="col" className="text-left text-[10px] uppercase tracking-[.07em] text-muted border-b border-ink py-1.5 px-2">Study</th>
              <th scope="col" className="text-left text-[10px] uppercase tracking-[.07em] text-muted border-b border-ink py-1.5 px-2">Title</th>
              <th scope="col" className="text-left text-[10px] uppercase tracking-[.07em] text-muted border-b border-ink py-1.5 px-2">Reason</th>
            </tr>
          </thead>
          <tbody>
            {flagged.map((s) => (
              <tr key={s.id}>
                <td className="border-b border-line py-1.5 px-2 text-ink-2 align-top font-mono text-muted">{s.id}</td>
                <td className="border-b border-line py-1.5 px-2 text-ink-2 align-top">{s.title}</td>
                <td className="border-b border-line py-1.5 px-2 text-ink-2 align-top text-gap">{s.review_reason ?? "flagged for review"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
