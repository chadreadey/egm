import type { GapNarrative } from "@egm/shared";

export interface GapCardsProps {
  gaps: GapNarrative[];
  /** Model id and run date, shown on every card — AI content carries its provenance (spec §2). */
  stamp?: string;
}

/**
 * Proposed research questions, one card per gap. Every card is labelled AI-generated and
 * unverified. Payer gaps (ADR-010: an outcome row whose claims/administrative-database
 * cell is empty) are named "PAYER GAP", per the design partner's decision.
 */
export function GapCards({ gaps, stamp }: GapCardsProps) {
  return (
    <div className="max-w-[760px] space-y-3" aria-label="Proposed research questions">
      {gaps.map((gap, i) => (
        <article key={i} className="border border-ai-line bg-ai p-4">
          <div className="text-[9.5px] font-semibold tracking-[.08em] text-ai-ink">
            CANDIDATE GAP · AI-GENERATED · VERIFY BEFORE CITING
          </div>
          <div className="mt-2 font-mono text-[10px] uppercase tracking-wide text-gap">
            {gap.gap_type === "payer" ? "PAYER GAP" : "GAP"}
          </div>
          <h3 className="font-serif text-[15px] font-semibold leading-snug my-1">{gap.q}</h3>
          <p className="text-[13px] text-ink-2 mb-1">
            <strong className="text-ink">Why it matters.</strong> {gap.why}
          </p>
          <p className="text-[13px] text-ink-2">
            <strong className="text-ink">Proposed design.</strong> {gap.d}
          </p>
          {stamp && <p className="mt-3 font-mono text-[10px] text-muted">{stamp}</p>}
        </article>
      ))}
    </div>
  );
}
