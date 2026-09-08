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
      <h2 className="font-serif text-lg mb-2">
        Needs review{flagged.length > 0 && <span className="font-mono text-sm text-amber ml-2">({flagged.length})</span>}
      </h2>
      {flagged.length === 0 ? (
        <p className="text-xs text-ink/60">No studies are flagged for review.</p>
      ) : (
        <ul className="text-xs space-y-1">
          {flagged.map((s) => (
            <li key={s.id} className="flex gap-2">
              <span className="font-mono text-ink/50">{s.id}</span>
              <span className="flex-1">{s.title}</span>
              <span className="text-amber">{s.review_reason ?? "flagged for review"}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
