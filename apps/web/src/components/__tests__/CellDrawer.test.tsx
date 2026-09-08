import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { CellDrawer } from "../CellDrawer";
import { fiveRowTaxonomy } from "../../__fixtures__/testTaxonomy";
import { makeCell, makeMatrix } from "../../__fixtures__/matrixHelpers";
import type { Study } from "@egm/shared";

describe("CellDrawer", () => {
  it("shows an instructional message when nothing is selected", () => {
    const matrix = makeMatrix([]);
    render(<CellDrawer cell={null} studies={[]} matrix={matrix} taxonomy={fiveRowTaxonomy} />);
    expect(screen.getByText(/select a cell/i)).toBeInTheDocument();
  });

  it("lists missing populations in the Not observed column for a partial cell", () => {
    const cell = makeCell({
      outcome: "A",
      design: "RCT",
      state: "partial",
      count: 2,
      study_ids: ["s1", "s2"],
      coverage: { adult: true, pediatric: false, us: true, ex_us: false, indications: ["uc"] },
    });
    const matrix = makeMatrix([cell]);
    const studies: Study[] = [
      {
        id: "s1",
        title: "Adult US switching cohort",
        source: "PubMed",
        source_tier: "indexed",
        needs_review: false,
      },
      {
        id: "s2",
        title: "Adult US registry follow-up",
        source: "PubMed",
        source_tier: "indexed",
        needs_review: false,
      },
    ];
    render(<CellDrawer cell={cell} studies={studies} matrix={matrix} taxonomy={fiveRowTaxonomy} />);

    const notObserved = screen.getByText("Not observed").closest("div")!;
    expect(within(notObserved).getByText("Pediatric")).toBeInTheDocument();
    expect(within(notObserved).getByText("Ex-US")).toBeInTheDocument();
    expect(within(notObserved).queryByText("Adult")).not.toBeInTheDocument();

    const observed = screen.getByText("Observed").closest("div")!;
    expect(within(observed).getByText("Adult")).toBeInTheDocument();
    expect(within(observed).getByText("US")).toBeInTheDocument();

    expect(screen.getByText("Adult US switching cohort")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /what's still missing here/i })).toBeInTheDocument();
  });

  it("shows 'Nothing' observed and everything missing for a gap cell", () => {
    const cell = makeCell({ outcome: "A", design: "RCT", state: "gap", count: 0 });
    const matrix = makeMatrix([cell]);
    render(<CellDrawer cell={cell} studies={[]} matrix={matrix} taxonomy={fiveRowTaxonomy} />);
    expect(screen.getByText("Nothing")).toBeInTheDocument();
    const notObserved = screen.getByText("Not observed").closest("div")!;
    expect(within(notObserved).getByText("Adult")).toBeInTheDocument();
    expect(within(notObserved).getByText("Pediatric")).toBeInTheDocument();
    expect(within(notObserved).getByText("US")).toBeInTheDocument();
    expect(within(notObserved).getByText("Ex-US")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /what could i study here/i })).toBeInTheDocument();
  });
});
