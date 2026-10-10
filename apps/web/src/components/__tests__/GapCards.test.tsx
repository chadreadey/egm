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
  it("labels every gap card as AI-generated and unverified", () => {
    render(<GapCards gaps={[{ q: "Q1", why: "W", d: "D" }, { q: "Q2", why: "W", d: "D" }]} />);
    expect(screen.getAllByText("CANDIDATE GAP · AI-GENERATED · VERIFY BEFORE CITING")).toHaveLength(2);
  });

  it("stamps each card with model and run date when given", () => {
    render(<GapCards gaps={[{ q: "Q1", why: "W", d: "D" }]} stamp="model-x · run 2026-10-06" />);
    expect(screen.getByText("model-x · run 2026-10-06")).toBeInTheDocument();
  });
});
