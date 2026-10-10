import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Legend } from "../Legend";

describe("Legend", () => {
  it("names every cell treatment and corner glyph explicitly", () => {
    render(<Legend />);
    for (const label of [
      "1 study",
      "2–4",
      "5+",
      "Partial coverage (some populations or regions only)",
      "Not scoreable",
      "Gap: no primary study",
      "Synthesis gap",
      "Trial in progress",
      "Grey literature only",
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it("does not reuse the full-size cell class for swatches", () => {
    const { container } = render(<Legend />);
    expect(container.querySelector(".egm-cell")).toBeNull();
  });
});
