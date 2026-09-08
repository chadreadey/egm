import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Matrix } from "../Matrix";
import { fiveRowTaxonomy } from "../../__fixtures__/testTaxonomy";
import { makeCell, makeMatrix } from "../../__fixtures__/matrixHelpers";
import { demoMatrix, demoTaxonomy } from "../../__fixtures__/demoRun";

describe("Matrix", () => {
  it("renders N rows for an N-row taxonomy (v1 = 8 rows)", () => {
    render(
      <Matrix matrix={demoMatrix} taxonomy={demoTaxonomy} selected={null} onSelect={() => {}} />,
    );
    expect(screen.getAllByRole("row")).toHaveLength(demoMatrix.outcomes.length + 1); // + header row
  });

  it("renders exactly 5 rows for a 5-row taxonomy, never a hardcoded list", () => {
    const cells = fiveRowTaxonomy.outcomes.flatMap((o) =>
      fiveRowTaxonomy.designs.map((d) => makeCell({ outcome: o.code, design: d.code, state: "gap" })),
    );
    const matrix = makeMatrix(cells);
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={() => {}} />);
    expect(screen.getAllByRole("row")).toHaveLength(6); // 5 outcome rows + header row
  });

  it("renders a gap cell with GAP text and a gap-naming aria-label", () => {
    const cell = makeCell({ outcome: "A", design: "RCT", state: "gap", count: 0 });
    const matrix = makeMatrix([cell]);
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={() => {}} />);
    const button = screen.getByRole("button", { name: /gap/i });
    expect(button).toHaveTextContent("GAP");
    expect(button.getAttribute("aria-label")).toMatch(/: gap$/);
  });

  it("renders a not_scoreable cell as not focusable", () => {
    const cell = makeCell({ outcome: "A", design: "SLR", state: "not_scoreable", count: 0 });
    const matrix = makeMatrix([cell]);
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={() => {}} />);
    const button = screen.getByRole("button", { name: /not scoreable/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("tabIndex", "-1");
  });

  it("shows derived badges on a partial cell, capped at 3", () => {
    const cell = makeCell({
      outcome: "A",
      design: "RCT",
      state: "partial",
      count: 2,
      coverage: { adult: true, pediatric: false, us: true, ex_us: false, indications: ["uc"] },
    });
    const matrix = makeMatrix([cell]);
    render(
      <Matrix
        matrix={matrix}
        taxonomy={fiveRowTaxonomy}
        selected={null}
        onSelect={() => {}}
        totalIndications={3}
      />,
    );
    expect(screen.getByText("ADULT")).toBeInTheDocument();
    expect(screen.getByText("US")).toBeInTheDocument();
    expect(screen.getByText("1/3 IND")).toBeInTheDocument();
  });

  it("calls onSelect when an evidence cell is clicked", async () => {
    const user = userEvent.setup();
    const cell = makeCell({
      outcome: "A",
      design: "RCT",
      state: "evidence",
      count: 3,
      coverage: { adult: true, pediatric: true, us: true, ex_us: true, indications: [] },
    });
    const matrix = makeMatrix([cell]);
    const onSelect = vi.fn();
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={onSelect} />);
    await user.click(screen.getByRole("button", { name: /3 studies/i }));
    expect(onSelect).toHaveBeenCalledWith(cell);
  });
});
