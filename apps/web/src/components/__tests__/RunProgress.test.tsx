import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RunProgress } from "../RunProgress";

describe("RunProgress", () => {
  it("renders a determinate bar with real numbers — never a bare spinner", () => {
    render(
      <RunProgress percent={25} stageLabel="Screening 10 of 20 abstracts" stageDone={10} stageTotal={20} elapsedMs={65_000} />,
    );

    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "25");
    expect(screen.getByText("25%")).toBeInTheDocument();
    expect(screen.getByText(/screening 10 of 20 abstracts/i)).toBeInTheDocument();
    expect(screen.getByText(/elapsed 1m 05s/i)).toBeInTheDocument();
  });

  it("formats elapsed time under a minute in seconds only", () => {
    render(<RunProgress percent={5} stageLabel="Retrieving" elapsedMs={7_000} />);
    expect(screen.getByText(/elapsed 7s/i)).toBeInTheDocument();
  });

  it("shows no ETA on the first progress tick", () => {
    render(<RunProgress percent={10} stageLabel="Screening 2 of 20 abstracts" stageDone={2} stageTotal={20} elapsedMs={5_000} />);
    expect(screen.queryByText(/left \(estimate\)/i)).not.toBeInTheDocument();
  });

  it("shows a labelled ETA once at least two progress ticks have been observed", async () => {
    const { rerender } = render(
      <RunProgress percent={10} stageLabel="Screening 2 of 20 abstracts" stageDone={2} stageTotal={20} elapsedMs={5_000} />,
    );
    expect(screen.queryByText(/left \(estimate\)/i)).not.toBeInTheDocument();

    // Advance real time so the two samples have a nonzero, positive-rate delta.
    await new Promise((resolve) => setTimeout(resolve, 10));

    rerender(
      <RunProgress percent={20} stageLabel="Screening 4 of 20 abstracts" stageDone={4} stageTotal={20} elapsedMs={10_000} />,
    );

    expect(screen.getByText(/left \(estimate\)/i)).toBeInTheDocument();
  });

  it("never renders an ETA once the run reaches 100%", () => {
    const { rerender } = render(<RunProgress percent={50} stageLabel="Classifying" elapsedMs={5_000} />);
    rerender(<RunProgress percent={100} stageLabel="Mining the research agenda" elapsedMs={10_000} />);
    expect(screen.queryByText(/left \(estimate\)/i)).not.toBeInTheDocument();
  });
});
