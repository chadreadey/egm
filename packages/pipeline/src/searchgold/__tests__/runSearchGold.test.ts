// The runner against a fake network: no real request is made. Gold PMIDs 1-3 and one NCT ID.
//   PMID 1: inside every PubMed query's cap            -> within cap
//   PMID 2: matches the outcome queries, but not top-N  -> reachable only
//   PMID 3: matched by the drug clause alone            -> outcome filters drop it
//   NCT-1:  inside the registry query's cap
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { loadTaxonomy } from "@egm/shared";
import { createHttp } from "../../retrieval/http";
import { loadBiosimilarFixture } from "../../synonyms/purpleBook";
import { runSearchGoldCase } from "../runSearchGold";
import { DEFAULT_RETRIEVAL_CAP } from "../../retrieval/cap";

const taxonomy = loadTaxonomy(JSON.parse(readFileSync(new URL("../../../../../taxonomy/taxonomy_v1.json", import.meta.url), "utf8")));

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function fakeFetch() {
  return vi.fn(async (url: string) => {
    const u = new URL(url);
    if (u.host === "eutils.ncbi.nlm.nih.gov") {
      const term = u.searchParams.get("term") ?? "";
      if (term.includes("[uid]")) {
        const asked = [...term.matchAll(/(\d+)\[uid\]/g)].map((m) => m[1]!);
        const isOutcomeQuery = term.includes("[MeSH]") || term.includes("[tiab]");
        const matches = isOutcomeQuery ? ["1", "2"] : ["1", "2", "3"];
        const ids = asked.filter((id) => matches.includes(id));
        return json({ esearchresult: { count: String(ids.length), idlist: ids } });
      }
      return json({ esearchresult: { count: "500", idlist: ["1", "99"] } });
    }
    if (u.searchParams.has("filter.ids")) {
      return json({ studies: [{ protocolSection: { identificationModule: { nctId: "NCT-1" } } }] });
    }
    return json({ totalCount: 40, studies: [{ protocolSection: { identificationModule: { nctId: "NCT-1", briefTitle: "t" } } }] });
  });
}

describe("runSearchGoldCase", () => {
  it("records hits inside the cap, reachable gold, and why the rest were missed", async () => {
    const fetchMock = fakeFetch();
    const run = await runSearchGoldCase(
      {
        case_id: "t",
        drug: { query_name: "evolocumab" },
        items: [{ ids: { pmid: "1" } }, { ids: { pmid: "2" } }, { ids: { pmid: "3" } }, { ids: { nct: "NCT-1" } }, { ids: {} }],
      },
      {
        http: createHttp({ fetch: fetchMock, sleep: async () => {} }),
        pubmedConfig: { tool: "test", email: "test@example.invalid" },
        taxonomy,
        fixture: loadBiosimilarFixture(),
        now: () => new Date("2026-11-18T00:00:00Z"),
      },
    );

    expect(run.mode).toBe("live");
    expect(run.captured_at).toBe("2026-11-18");
    const pubmed = run.queries.filter((q) => q.source === "pubmed");
    expect(pubmed.length).toBeGreaterThan(0);
    for (const q of pubmed) {
      expect(q.cap).toBe(DEFAULT_RETRIEVAL_CAP); // the runner uses the pipeline default when no --cap is given (ADR-031)
      expect(q.hit_count).toBe(500);
      expect(q.gold_ids_within_cap).toEqual(["1"]);
      expect(q.gold_ids_reachable).toEqual(["1", "2"]);
    }
    const ct = run.queries.find((q) => q.source === "clinicaltrials.gov")!;
    expect(ct.hit_count).toBe(40);
    expect(ct.gold_ids_within_cap).toEqual(["NCT-1"]);
    expect(run.diagnostics).toEqual({
      pubmed_reachable: ["1", "2"],
      pubmed_drug_clause_matches_but_outcome_filters_drop: ["3"],
      pubmed_drug_clause_misses: [],
      ctgov_reachable: ["NCT-1"],
    });
    // NCBI etiquette: every E-utilities call names the tool and a contact.
    const eutils = fetchMock.mock.calls.map((c) => new URL(c[0] as string)).filter((u) => u.host === "eutils.ncbi.nlm.nih.gov");
    expect(eutils.every((u) => u.searchParams.get("tool") === "test")).toBe(true);
  });
});
