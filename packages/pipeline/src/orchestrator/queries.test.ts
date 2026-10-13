import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadTaxonomy, type Taxonomy } from "@egm/shared";
import { buildQueriesForSubject, outcomeSearchClause } from "./runPipeline.js";

const v1: Taxonomy = loadTaxonomy(
  JSON.parse(readFileSync(fileURLToPath(new URL("../../../../taxonomy/taxonomy_v1.json", import.meta.url)), "utf8")),
);
const CLAUSE = '("tamoxifen")';

describe("buildQueriesForSubject", () => {
  it("searches each applicable row by its authored vocabulary, never its label as a phrase", () => {
    const qs = buildQueriesForSubject(CLAUSE, v1, { modality: "biosimilar", has_substitutable_alternative: true });
    const pubmed = qs.filter((q) => q.source === "pubmed");
    expect(pubmed).toHaveLength(4); // 8 rows / OUTCOME_GROUP_SIZE 2
    expect(pubmed[0]!.query_string).toContain('"Treatment Outcome"[MeSH]');
    expect(pubmed.some((q) => q.query_string.includes('"Clinical effectiveness"'))).toBe(false);
    expect(qs.filter((q) => q.source === "clinicaltrials.gov")).toEqual([{ source: "clinicaltrials.gov", query_string: CLAUSE }]);
  });

  it("does not search rows the subject suppresses", () => {
    const qs = buildQueriesForSubject(CLAUSE, v1, {});
    const all = qs.map((q) => q.query_string).join(" ");
    expect(all).not.toMatch(/immunogenicity/i);
    expect(all).not.toContain('"Drug Substitution"[MeSH]');
    expect(qs.filter((q) => q.source === "pubmed")).toHaveLength(3); // 6 applicable rows / 2
  });

  it("falls back to the label as a quoted phrase for a row with no search_terms", () => {
    const row = { code: "X", label: "Something new", definition: "d", applies_to: "all" as const };
    expect(outcomeSearchClause(row)).toBe('"Something new"');
    expect(outcomeSearchClause({ ...row, search_terms: "a[tiab] OR b[tiab]" })).toBe("(a[tiab] OR b[tiab])");
  });
});
