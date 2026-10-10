import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { RunLibrary, type RunSummary } from "../RunLibrary";
import { includedStudy, makeRun, needsReviewStudy } from "../../__tests__/testRun";

function summary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    id: "r1",
    created_at: "2026-09-07T00:00:00.000Z",
    status: "done",
    subjects: ["ustekinumab"],
    ...overrides,
  };
}

describe("RunLibrary", () => {
  it("labels an in-flight run 'in progress' rather than its raw internal status", () => {
    render(<RunLibrary runs={[summary({ status: "screening" })]} onOpen={vi.fn()} />);
    expect(screen.getByRole("button", { name: /in progress/i })).toBeInTheDocument();
    expect(screen.queryByText(/screening/i)).not.toBeInTheDocument();
  });

  it("labels every in-progress MapRun status the same way", () => {
    const statuses = ["retrieving", "screening", "classifying", "synthesizing"] as const;
    for (const status of statuses) {
      const { unmount } = render(
        <RunLibrary runs={[summary({ id: `r-${status}`, status })]} onOpen={vi.fn()} />,
      );
      expect(screen.getByRole("button", { name: /in progress/i })).toBeInTheDocument();
      unmount();
    }
  });

  it("shows the raw status for a terminal run", () => {
    render(<RunLibrary runs={[summary({ status: "done" })]} onOpen={vi.fn()} />);
    expect(screen.getByRole("button", { name: /done/i })).toBeInTheDocument();
  });

  it("pluralises the study count", () => {
    render(
      <RunLibrary
        runs={[makeRun({ id: "one", studies: [includedStudy] }), makeRun({ id: "two", studies: [includedStudy, needsReviewStudy] })]}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText(/· 1 study$/)).toBeInTheDocument();
    expect(screen.getByText(/· 2 studies$/)).toBeInTheDocument();
  });
});
