import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ExecutedQuery } from "@egm/shared";
import { ProvenancePanel } from "../ProvenancePanel";

// EGM-37: the panel must let a reader tell "no evidence exists" from "the run stopped fetching"
// — the retrieval cap is an FM-1 (confident false gap) source when it is invisible.
const capped: ExecutedQuery = {
  source: "pubmed",
  query_string: "ustekinumab AND switch",
  hit_count: 214,
  fetched_count: 200,
  cap: 200,
  executed_at: "2026-09-22T09:00:00Z",
};
const complete: ExecutedQuery = {
  source: "clinicaltrials.gov",
  query_string: "ustekinumab",
  hit_count: 18,
  fetched_count: 18,
  cap: 200,
  executed_at: "2026-09-22T09:00:01Z",
};
const legacy: ExecutedQuery = {
  source: "pubmed",
  query_string: "old run",
  hit_count: 41,
  executed_at: "2026-08-14T09:12:04Z",
};

describe("ProvenancePanel — matched vs fetched", () => {
  it("shows Matched and Fetched columns per query", () => {
    render(<ProvenancePanel queries={[complete]} exclusions={[]} />);
    expect(screen.getByRole("columnheader", { name: /matched/i })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /fetched/i })).toBeInTheDocument();
    const row = screen.getByText("ustekinumab").closest("tr")!;
    expect(row).toHaveTextContent("18");
  });

  it("marks a query whose matches exceed what was fetched as capped, in text", () => {
    render(<ProvenancePanel queries={[capped, complete]} exclusions={[]} />);
    const cappedRow = screen.getByText("ustekinumab AND switch").closest("tr")!;
    expect(cappedRow).toHaveTextContent(/capped/i);
    const completeRow = screen.getByText("ustekinumab").closest("tr")!;
    expect(completeRow).not.toHaveTextContent(/capped/i);
  });

  it("warns below the table that capped queries may leave gaps, only when some query was capped", () => {
    const { unmount } = render(<ProvenancePanel queries={[capped, complete]} exclusions={[]} />);
    expect(screen.getByText(/1 of 2 queries hit the retrieval cap/i)).toBeInTheDocument();
    expect(screen.getByText(/may be reported as gaps/i)).toBeInTheDocument();
    unmount();

    render(<ProvenancePanel queries={[complete]} exclusions={[]} />);
    expect(screen.queryByText(/hit the retrieval cap/i)).not.toBeInTheDocument();
  });

  it("renders a pre-cap query with an unknown fetched count, never as capped", () => {
    render(<ProvenancePanel queries={[legacy]} exclusions={[]} />);
    const row = screen.getByText("old run").closest("tr")!;
    expect(row).toHaveTextContent("—");
    expect(row).not.toHaveTextContent(/capped/i);
    expect(screen.queryByText(/hit the retrieval cap/i)).not.toBeInTheDocument();
  });

  // Found by the natalizumab verification run: 3 of 126 matched records were Bookshelf documents
  // the parser could not read. Nothing was capped, so the panel must not say so (FM-7).
  it("names unread records as unread, not as capped, when a query lost records under the cap", () => {
    const unread: ExecutedQuery = {
      source: "pubmed",
      query_string: "natalizumab AND costs",
      hit_count: 126,
      fetched_count: 123,
      cap: 300,
      executed_at: "2026-09-29T09:00:00Z",
    };
    render(<ProvenancePanel queries={[unread, complete]} exclusions={[]} />);
    const row = screen.getByText("natalizumab AND costs").closest("tr")!;
    expect(row).toHaveTextContent(/3 not read/i);
    expect(row).not.toHaveTextContent(/capped/i);
    expect(screen.queryByText(/hit the retrieval cap/i)).not.toBeInTheDocument();
    expect(screen.getByText(/3 matched records could not be read/i)).toBeInTheDocument();
  });
});
