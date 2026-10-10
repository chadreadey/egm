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
    expect(screen.getAllByRole("row")).toHaveLength(demoMatrix.outcomes.length + 2); // + two header rows
  });

  it("renders exactly 5 rows for a 5-row taxonomy, never a hardcoded list", () => {
    const cells = fiveRowTaxonomy.outcomes.flatMap((o) =>
      fiveRowTaxonomy.designs.map((d) => makeCell({ outcome: o.code, design: d.code, state: "gap" })),
    );
    const matrix = makeMatrix(cells);
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={() => {}} />);
    expect(screen.getAllByRole("row")).toHaveLength(7); // 5 outcome rows + two header rows
  });

  it("renders a gap cell with GAP text and a gap-naming aria-label", () => {
    const cell = makeCell({ outcome: "A", design: "RCT", state: "gap", count: 0 });
    const matrix = makeMatrix([cell]);
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={() => {}} />);
    const button = screen.getByRole("gridcell", { name: /gap/i });
    expect(button).toHaveTextContent("Gap");
    expect(button.getAttribute("aria-label")).toMatch(/: gap$/);
  });

  it("renders a not_scoreable cell focusable-but-inert", async () => {
    const user = userEvent.setup();
    const cell = makeCell({ outcome: "A", design: "SLR", state: "not_scoreable", count: 0 });
    const onSelect = vi.fn();
    render(<Matrix matrix={makeMatrix([cell])} taxonomy={fiveRowTaxonomy} selected={null} onSelect={onSelect} />);
    const button = screen.getByRole("gridcell", { name: /not scoreable/i });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    expect(onSelect).not.toHaveBeenCalled();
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

  it("names partial coverage in the accessible label", () => {
    const cell = makeCell({
      outcome: "A",
      design: "RCT",
      state: "partial",
      count: 2,
      coverage: { adult: true, pediatric: false, us: true, ex_us: false, indications: ["uc"] },
    });
    render(<Matrix matrix={makeMatrix([cell])} taxonomy={fiveRowTaxonomy} selected={null} onSelect={() => {}} totalIndications={3} />);
    expect(screen.getByRole("gridcell").getAttribute("aria-label")).toContain(
      "2 studies, partial coverage: ADULT, US, 1/3 IND",
    );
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
    await user.click(screen.getByRole("gridcell", { name: /3 studies/i }));
    expect(onSelect).toHaveBeenCalledWith(cell);
  });
});

describe("Matrix keyboard grid", () => {
  const cells = ["A", "B"].flatMap((o) =>
    ["RCT", "SLR"].map((d) =>
      makeCell({ outcome: o, design: d, state: o === "B" && d === "RCT" ? "gap" : "evidence", count: o === "B" && d === "RCT" ? 0 : 2 }),
    ),
  );
  const matrix = makeMatrix(cells);

  it("has exactly one tabbable cell (roving tabindex)", () => {
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={() => {}} />);
    const tabbable = screen.getAllByRole("gridcell").filter((c) => c.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
  });

  it("arrow keys move focus without selecting; Enter selects", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={onSelect} />);
    await user.tab();
    expect(document.activeElement).toHaveAttribute("data-row", "0");
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toHaveAttribute("data-row", "1");
    expect(onSelect).not.toHaveBeenCalled();
    await user.keyboard("{ArrowRight}{Enter}");
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ outcome: "B", design: "SLR" }));
  });

  it("] selects the next gap and moves focus to it", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={onSelect} />);
    await user.tab();
    await user.keyboard("]");
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ outcome: "B", design: "RCT", state: "gap" }));
    expect(document.activeElement).toHaveAttribute("data-row", "1");
    expect(document.activeElement).toHaveAttribute("data-col", "0");
  });

  it("Esc calls onClearSelection", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={{ outcome: "A", design: "RCT" }} onSelect={() => {}} onClearSelection={onClear} />);
    await user.tab();
    await user.keyboard("{Escape}");
    expect(onClear).toHaveBeenCalled();
  });

  it("highlights the selected cell and its headers; marks the synthesis column split", () => {
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={{ outcome: "B", design: "SLR" }} onSelect={() => {}} />);
    const sel = screen.getByRole("gridcell", { selected: true });
    expect(sel).toHaveClass("egm-cell--selected");
    expect(screen.getByRole("rowheader", { name: /Outcome B/ })).toHaveClass("bg-sel");
    expect(screen.getByRole("columnheader", { name: /^SLR/ })).toHaveClass("egm-col--synthesis-start");
  });

  it("shows an S corner badge on primary cells in a row without a review", () => {
    const tax = { ...fiveRowTaxonomy, designs: fiveRowTaxonomy.designs.map((d) => (d.code === "SLR" ? { ...d, synthesis: true } : d)) };
    const m = makeMatrix([
      makeCell({ outcome: "A", design: "RCT", state: "evidence", count: 3 }),
      makeCell({ outcome: "A", design: "SLR", state: "evidence", count: 0 }),
    ]);
    render(<Matrix matrix={m} taxonomy={tax} selected={null} onSelect={() => {}} />);
    expect(screen.getByRole("gridcell", { name: /Outcome A by Randomized controlled trial/ })).toHaveTextContent("S");
  });

  it("ignores Meta+] so browser shortcuts keep working", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={onSelect} />);
    await user.tab();
    await user.keyboard("{Meta>}]{/Meta}");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("keeps exactly one tab stop when cell (0,0) is missing", () => {
    const m = makeMatrix(
      [makeCell({ outcome: "A", design: "SLR", state: "evidence", count: 1 }), makeCell({ outcome: "B", design: "RCT", state: "gap" })],
      { outcomes: ["A", "B"], designs: ["RCT", "SLR"] },
    );
    render(<Matrix matrix={m} taxonomy={fiveRowTaxonomy} selected={null} onSelect={() => {}} />);
    const tabbable = screen.getAllByRole("gridcell").filter((c) => c.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
  });

  it("marks data tds presentational so only the buttons are gridcells", () => {
    const { container } = render(<Matrix matrix={matrix} taxonomy={fiveRowTaxonomy} selected={null} onSelect={() => {}} />);
    expect(container.querySelectorAll("tbody td:not([role='presentation'])")).toHaveLength(0);
  });
});
