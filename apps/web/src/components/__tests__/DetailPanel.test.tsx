import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ExecutedQuery, Study } from "@egm/shared";
import { DetailPanel, tentativeInCell } from "../detail/DetailPanel";
import { fiveRowTaxonomy } from "../../__fixtures__/testTaxonomy";
import { makeCell, makeMatrix } from "../../__fixtures__/matrixHelpers";

const q: ExecutedQuery[] = [{ source: "PubMed", query_string: "drugx AND biosimilar", hit_count: 42, executed_at: "2026-10-01T00:00:00Z" }];
const study = (o: Partial<Study> & { id: string }): Study => ({ title: o.id, source: "PubMed", source_tier: "indexed", needs_review: false, ...o });

describe("DetailPanel", () => {
  it("shows an instructional message when nothing is selected", () => {
    render(<DetailPanel cell={null} studies={[]} matrix={makeMatrix([])} taxonomy={fiveRowTaxonomy} queries={[]} quarantinedCount={0} onSelectCell={() => {}} />);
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
    render(<DetailPanel cell={cell} studies={studies} matrix={matrix} taxonomy={fiveRowTaxonomy} queries={[]} quarantinedCount={0} onSelectCell={() => {}} />);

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
    render(<DetailPanel cell={cell} studies={[]} matrix={matrix} taxonomy={fiveRowTaxonomy} queries={[]} quarantinedCount={0} onSelectCell={() => {}} />);
    expect(screen.getByText("Nothing")).toBeInTheDocument();
    const notObserved = screen.getByText("Not observed").closest("div")!;
    expect(within(notObserved).getByText("Adult")).toBeInTheDocument();
    expect(within(notObserved).getByText("Pediatric")).toBeInTheDocument();
    expect(within(notObserved).getByText("US")).toBeInTheDocument();
    expect(within(notObserved).getByText("Ex-US")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /what could i study here/i })).toBeInTheDocument();
  });

  it("groups studies by source tier with outbound id links", () => {
    const cell = makeCell({ outcome: "A", design: "RCT", state: "evidence", count: 2, study_ids: ["p", "t"] });
    render(<DetailPanel cell={cell} matrix={makeMatrix([cell])} taxonomy={fiveRowTaxonomy} queries={q} quarantinedCount={0} onSelectCell={() => {}}
      studies={[study({ id: "p", pmid: "123" }), study({ id: "t", nct_id: "NCT01", source_tier: "trials_registry" })]} />);
    expect(screen.getByText(/Published · 1/)).toBeInTheDocument();
    expect(screen.getByText(/Registered · 1/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "PMID 123" })).toHaveAttribute("href", "https://pubmed.ncbi.nlm.nih.gov/123/");
    expect(screen.getByRole("link", { name: "NCT01" })).toHaveAttribute("href", "https://clinicaltrials.gov/study/NCT01");
    expect(screen.queryByRole("heading", { name: /search scope/i })).not.toBeInTheDocument();
  });

  it("shows run-wide search scope, cell-scoped needs-review count, and the absence caveat for a gap", () => {
    const cell = makeCell({ outcome: "A", design: "RCT", state: "gap" });
    const flagged = study({ id: "f", needs_review: true, classification: { design: "RCT", outcomes: ["A"], population: "adult", geography: "US", indication: "uc" } as NonNullable<Study["classification"]> });
    const elsewhere = study({ id: "e", needs_review: true, classification: { design: "SLR", outcomes: ["A"], population: "adult", geography: "US", indication: "uc" } as NonNullable<Study["classification"]> });
    render(<DetailPanel cell={cell} matrix={makeMatrix([cell])} taxonomy={fiveRowTaxonomy} queries={q} quarantinedCount={2} onSelectCell={() => {}} studies={[flagged, elsewhere]} />);
    const scope = screen.getByRole("heading", { name: /search scope/i }).closest("section")!;
    expect(within(scope).getByText(/run-wide/i)).toBeInTheDocument();
    expect(within(scope).getByText("42")).toBeInTheDocument();
    expect(within(scope).getByText(/1 needs-review study was tentatively classified here/)).toBeInTheDocument();
    expect(within(scope).getByText(/2 batches quarantined/)).toBeInTheDocument();
    expect(within(scope).getByText(/not that none exists/)).toBeInTheDocument();
  });

  it("nearby evidence selects a sibling primary cell", async () => {
    const user = userEvent.setup();
    const onSelectCell = vi.fn();
    const tax = { ...fiveRowTaxonomy, designs: [...fiveRowTaxonomy.designs, { code: "COH", label: "Cohort", definition: "COH", primary_evidence: true }],
      gap_rules: { primary_evidence_columns: ["RCT", "COH"], non_suppressing_columns: ["SLR"] } };
    const gap = makeCell({ outcome: "A", design: "RCT", state: "gap" });
    const coh = makeCell({ outcome: "A", design: "COH", state: "evidence", count: 4 });
    render(<DetailPanel cell={gap} matrix={makeMatrix([gap, coh])} taxonomy={tax} queries={[]} quarantinedCount={0} onSelectCell={onSelectCell} studies={[]} />);
    await user.click(screen.getByRole("button", { name: "COH · 4" }));
    expect(onSelectCell).toHaveBeenCalledWith(coh);
  });

  it("expands a study to show its screening reason and confidence", async () => {
    const user = userEvent.setup();
    const cell = makeCell({ outcome: "A", design: "RCT", state: "evidence", count: 1, study_ids: ["s"] });
    const s = study({ id: "s", screen: { include: true, reason: "Reports switching outcomes", rule: "S-03" },
      classification: { design: "RCT", outcomes: ["A"], population: "adult", geography: "US", indication: "uc", confidence: 0.91 } as NonNullable<Study["classification"]> });
    render(<DetailPanel cell={cell} matrix={makeMatrix([cell])} taxonomy={fiveRowTaxonomy} queries={[]} quarantinedCount={0} onSelectCell={() => {}} studies={[s]} />);
    await user.click(screen.getByRole("button", { name: /^s/ }));
    expect(screen.getByText(/Screened in: Reports switching outcomes \(rule S-03\)/)).toBeInTheDocument();
    expect(screen.getByText(/Classification confidence: 0.91/)).toBeInTheDocument();
  });

  it("tentativeInCell counts by classification, not study_ids", () => {
    const s = study({ id: "x", needs_review: true, classification: { design: "RCT", outcomes: ["A", "B"], population: "adult", geography: "US", indication: "uc" } });
    expect(tentativeInCell([s], { outcome: "B", design: "RCT" })).toHaveLength(1);
    expect(tentativeInCell([{ ...s, needs_review: false }], { outcome: "B", design: "RCT" })).toHaveLength(0);
  });
});
