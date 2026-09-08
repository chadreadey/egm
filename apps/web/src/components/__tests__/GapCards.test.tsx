import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { GapCards } from "../GapCards";
import type { GapNarrative } from "@egm/shared";

describe("GapCards", () => {
  it("renders a PAYER GAP eyebrow for a payer gap card", () => {
    const gaps: GapNarrative[] = [
      { q: "Ordinary gap question?", why: "why", d: "design", gap_type: "cell" },
      { q: "Payer gap question?", why: "why", d: "design", gap_type: "payer" },
      { q: "Another ordinary gap?", why: "why", d: "design" },
    ];
    render(<GapCards gaps={gaps} />);
    expect(screen.getByText("PAYER GAP")).toBeInTheDocument();
    expect(screen.getAllByText("GAP")).toHaveLength(2);
  });
});
