import { CORNER_BADGE_LABELS, type CornerBadgeKey } from "../lib/cornerBadges";

const GLYPHS: { key: CornerBadgeKey; glyph: string }[] = [
  { key: "synthesis_gap", glyph: "S" },
  { key: "trial_in_progress", glyph: "T" },
  { key: "grey_only", glyph: "G" },
];

const SWATCHES: { cls: string; label: string }[] = [
  { cls: "egm-swatch--evidence-1", label: "1 study" },
  { cls: "egm-swatch--evidence-2-4", label: "2–4" },
  { cls: "egm-swatch--evidence-5+", label: "5+" },
  { cls: "egm-swatch--evidence-2-4 egm-swatch--partial", label: "Partial coverage (some populations or regions only)" },
  { cls: "egm-swatch--not-scoreable", label: "Not scoreable" },
  { cls: "egm-swatch--gap", label: "Gap: no primary study" },
];

/**
 * Names every cell treatment explicitly — an unlabeled state reads as a rendering bug
 * (docs/01-architecture/frontend.md "States & accessibility"), plus the corner glyphs.
 */
export function Legend() {
  return (
    <ul
      className="flex flex-wrap gap-x-4 gap-y-2 font-sans text-xs text-ink py-2"
      aria-label="Matrix legend"
    >
      {SWATCHES.map(({ cls, label }) => (
        <li key={label} className="flex items-center gap-2">
          <span className={`egm-swatch ${cls}`} aria-hidden="true" />
          <span>{label}</span>
        </li>
      ))}
      {GLYPHS.map(({ key, glyph }) => (
        <li key={key} className="flex items-center gap-2">
          <span
            className="font-mono text-[9px] font-semibold leading-none px-[3px] py-[2px] bg-paper text-ink border border-ink-2"
            aria-hidden="true"
          >
            {glyph}
          </span>
          <span>{CORNER_BADGE_LABELS[key].split(":")[0]}</span>
        </li>
      ))}
    </ul>
  );
}
