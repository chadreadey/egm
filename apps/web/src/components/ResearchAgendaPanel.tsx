import type { ResearchAgendaItem, Study } from "@egm/shared";

export interface ResearchAgendaPanelProps {
  items: ResearchAgendaItem[];
  studies: Study[];
}

/**
 * Verbatim future-research quotes mined from included reviews (EGM-31, ADR-016). These are
 * OTHER AUTHORS' claims about what should be studied next — never this tool's own gap
 * analysis — so the heading and styling are deliberately distinct from `<GapCards>` (a
 * different visual language, not a variant of it) to keep that distinction impossible to miss.
 */
export function ResearchAgendaPanel({ items, studies }: ResearchAgendaPanelProps) {
  const studyById = new Map(studies.map((s) => [s.id, s] as const));

  return (
    <section aria-label="Research agenda from reviews" className="font-sans text-sm text-ink">
      <h2 className="font-serif text-[15px] font-semibold mb-1">Research agenda from reviews</h2>
      <p className="text-xs text-muted mb-3">
        Other authors&rsquo; own future-research statements, quoted verbatim from included studies — not this
        tool&rsquo;s gap analysis.
      </p>
      {items.length === 0 ? (
        <p className="text-xs text-muted">No future-research statements were mined from this run&rsquo;s studies.</p>
      ) : (
        <ul className="max-w-[760px] space-y-4">
          {items.map((item, i) => {
            const study = studyById.get(item.study_id);
            return (
              <li key={i}>
                <blockquote className="border-l-2 border-ink pl-3.5 font-serif">
                  <p className="text-sm">&ldquo;{item.quote}&rdquo;</p>
                  <footer className="mt-1 font-mono text-[11px] text-muted">
                    — {study?.title ?? item.study_id}
                    {item.section && <span className="text-[10px] uppercase ml-2">{item.section}</span>}
                  </footer>
                </blockquote>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
