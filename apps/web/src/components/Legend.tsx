/**
 * Names all four cell treatments explicitly — an unlabeled state reads as a
 * rendering bug (docs/01-architecture/frontend.md "States & accessibility").
 * The three ADR-009 cell states (evidence/partial/gap) plus the not-scoreable
 * treatment that sits outside the gap-detection question entirely.
 */
export function Legend() {
  return (
    <ul
      className="egm-legibility-scope flex flex-wrap gap-4 font-sans text-xs text-ink py-2"
      aria-label="Matrix legend"
    >
      <li className="flex items-center gap-2">
        <span className="egm-cell egm-cell--evidence-4-7 inline-block w-4 h-4 border border-line" aria-hidden="true" />
        Evidence
      </li>
      <li className="flex items-center gap-2">
        <span
          className="egm-cell egm-cell--evidence-2-3 egm-cell--partial inline-block w-4 h-4 border border-line"
          aria-hidden="true"
        />
        Partial coverage
      </li>
      <li className="flex items-center gap-2">
        <span className="egm-cell egm-cell--gap inline-block w-4 h-4 border border-line" aria-hidden="true" />
        Gap
      </li>
      <li className="flex items-center gap-2">
        <span className="egm-cell egm-cell--not-scoreable inline-block w-4 h-4 border border-line" aria-hidden="true" />
        Not scoreable
      </li>
    </ul>
  );
}
