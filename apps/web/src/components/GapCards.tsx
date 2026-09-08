import type { GapNarrative } from "@egm/shared";

export interface GapCardsProps {
  gaps: GapNarrative[];
}

/**
 * Three proposed research questions. Payer gaps (ADR-010: an outcome row whose
 * claims/administrative-database cell is empty) get the amber left rule and the
 * "PAYER GAP" eyebrow — named as such, per the design partner's decision.
 */
export function GapCards({ gaps }: GapCardsProps) {
  return (
    <div className="grid gap-3 sm:grid-cols-3" aria-label="Proposed research questions">
      {gaps.map((gap, i) => {
        const isPayer = gap.gap_type === "payer";
        return (
          <article
            key={i}
            className={`bg-porcelain border border-line rounded-md p-3 ${isPayer ? "border-l-4 border-l-amber" : ""}`}
          >
            <div className="font-mono text-[10px] uppercase tracking-wide text-amber mb-1">
              {isPayer ? "PAYER GAP" : "GAP"}
            </div>
            <h3 className="font-serif text-base leading-snug mb-1">{gap.q}</h3>
            <p className="text-xs text-ink/70 mb-2">{gap.why}</p>
            <p className="text-xs font-mono text-ink/60">{gap.d}</p>
          </article>
        );
      })}
    </div>
  );
}
