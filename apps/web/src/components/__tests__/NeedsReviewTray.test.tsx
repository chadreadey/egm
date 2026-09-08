import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Study } from "@egm/shared";
import { NeedsReviewTray } from "../NeedsReviewTray";

const base: Study = {
  id: "S-1",
  title: "Some study",
  source: "PubMed",
  source_tier: "indexed",
  needs_review: false,
};

describe("NeedsReviewTray", () => {
  it("shows no count when nothing needs review", () => {
    render(<NeedsReviewTray studies={[base]} />);
    expect(screen.getByRole("heading", { name: /^needs review$/i })).toBeInTheDocument();
  });

  it("lists flagged studies with their review_reason and a visible count", () => {
    const flagged: Study = { ...base, id: "S-2", needs_review: true, review_reason: "Low confidence classification" };
    render(<NeedsReviewTray studies={[base, flagged]} />);
    expect(screen.getByRole("heading", { name: /needs review/i })).toHaveTextContent("(1)");
    expect(screen.getByText(/low confidence classification/i)).toBeInTheDocument();
  });
});
