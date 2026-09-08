import { useState } from "react";

const BODY_CLASS = "egm-legibility-check";

/**
 * Greyscales the matrix + legend (via a body class toggling the `.egm-legibility-scope`
 * filter in matrix.css) so partial-vs-evidence and gap-vs-evidence can be sanity-checked
 * without color (EGM-29 AC: distinguishable in greyscale and under CVD simulation).
 */
export function LegibilityToggle() {
  const [on, setOn] = useState(false);

  function toggle() {
    const next = !on;
    setOn(next);
    document.body.classList.toggle(BODY_CLASS, next);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={on}
      className="font-sans text-xs border border-line rounded px-2 py-1 text-ink hover:bg-line/30"
    >
      {on ? "Legibility check: on" : "Legibility check: off"}
    </button>
  );
}
