import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Matrix, Study, Taxonomy } from "@egm/shared";
import { createModelClient } from "../llm/client.js";
import { createFakeAnthropicClient } from "../llm/testUtils.js";
import { loadPrompt } from "./promptLoader.js";
import { synthesize } from "./synthesize.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, "../../fixtures/stages");
const taxonomyV1: Taxonomy = JSON.parse(
  readFileSync(path.resolve(here, "../../../../taxonomy/taxonomy_v1.json"), "utf8"),
);
const matrix: Matrix = JSON.parse(readFileSync(path.join(fixturesDir, "synthesize-matrix.json"), "utf8"));

const studies: Study[] = [
  { id: "e1", title: "RCT effectiveness study", source: "pubmed", source_tier: "indexed", needs_review: false, screen: { include: true, reason: "in scope" } },
  { id: "p1", title: "Partial persistence cohort", source: "pubmed", source_tier: "indexed", needs_review: false, screen: { include: true, reason: "in scope" } },
];

describe("synthesize", () => {
  it("returns exactly 3 narratives with the payer gap ranked first, gap_type assigned deterministically", async () => {
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          gaps: [
            { q: "What claims evidence exists for persistence?", why: "Payers need claims data on persistence.", d: "Registry secondary analysis of a public biosimilar-switch registry, adult UC patients." },
            { q: "Is persistence evidence complete across geographies?", why: "Only US adult data exists so far.", d: "Chart review at a single European IBD infusion center." },
            { q: "What claims evidence exists for effectiveness?", why: "No claims-based effectiveness analysis exists.", d: "CMS public use file analysis of effectiveness proxies in Medicare claims." },
          ],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await synthesize({ matrix, studies, taxonomy: taxonomyV1, client });

    expect(result.gaps).toHaveLength(3);
    expect(result.gaps[0]!.gap_type).toBe("payer"); // PER x CLM, ranked first
    expect(result.gaps[1]!.gap_type).toBe("coverage"); // PER x RCT, partial
    expect(result.gaps[2]!.gap_type).toBe("cell"); // EFF x CLM, ordinary gap

    for (const gap of result.gaps) {
      expect(gap.d).not.toMatch(/marketscan/i);
      expect(gap.d).not.toMatch(/optum/i);
      expect(gap.d).not.toMatch(/iqvia/i);
    }
    expect(result.quarantined).toBeUndefined();
  });

  it("passes the payer-gap cell into the prompt so the model can name it as such", async () => {
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          gaps: [
            { q: "q1", why: "w1", d: "Chart review at a single practice site." },
            { q: "q2", why: "w2", d: "Survey of prescribers." },
            { q: "q3", why: "w3", d: "MEPS analysis." },
          ],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    await synthesize({ matrix, studies, taxonomy: taxonomyV1, client });

    const sentUser = String(fake.calls[0]!.messages[0]!.content);
    expect(sentUser).toContain("PAYER GAP");
  });

  it("the synthesize.v2.md prompt itself states the free-public-data constraint (ADR-015)", () => {
    const { text } = loadPrompt("synthesize.v2.md", { gap_candidates: "", study_titles: "", analyst_note: "" });
    expect(text).toContain("MarketScan");
    expect(text).toContain("Optum");
    expect(text).toContain("IQVIA");
    expect(text).toMatch(/FAILED OUTPUT/i);
  });

  it("makes no model call and returns no gaps when the matrix has no candidates", async () => {
    const fake = createFakeAnthropicClient([]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    const noGaps: Matrix = { ...matrix, payer_gap_rows: [], cells: matrix.cells.map((c) => ({ ...c, state: "evidence" as const, flags: [] })) };

    const result = await synthesize({ matrix: noGaps, studies, taxonomy: taxonomyV1, client });

    expect(fake.calls).toHaveLength(0);
    expect(result).toMatchObject({ gaps: [], candidate_count: 0, skipped: true, retries: 0 });
    expect(result.quarantined).toBeUndefined();
    // No call means no prompt hash to record — provenance must not imply synthesis ran.
    expect(result.prompt_hash).toBeUndefined();
  });

  it("asks for exactly one narrative when the matrix holds one candidate, and rejects a padded answer", async () => {
    const one: Matrix = {
      ...matrix,
      payer_gap_rows: [],
      cells: matrix.cells.map((c, i) => (i === 0 ? { ...c, state: "gap" as const, flags: [] } : { ...c, state: "evidence" as const, flags: [] })),
    };
    const padded = JSON.stringify({ gaps: [{ q: "q1", why: "w1", d: "d1" }, { q: "invented", why: "w2", d: "d2" }] });
    const fake = createFakeAnthropicClient([{ text: padded }, { text: JSON.stringify({ gaps: [{ q: "q1", why: "w1", d: "d1" }] }) }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await synthesize({ matrix: one, studies, taxonomy: taxonomyV1, client });

    // One candidate must not shrink the output budget below what a single narrative needs.
    expect(fake.calls[0]!.max_tokens).toBe(924);
    expect(fake.calls).toHaveLength(2); // the padded answer failed validation and was re-asked
    expect(result.candidate_count).toBe(1);
    expect(result.gaps).toEqual([{ q: "q1", why: "w1", d: "d1", gap_type: "cell" }]);
  });

  it("quarantines rather than fabricating gaps when the batch is invalid twice", async () => {
    const fake = createFakeAnthropicClient([{ text: "not json" }, { text: "still not json" }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await synthesize({ matrix, studies, taxonomy: taxonomyV1, client });

    expect(result.gaps).toHaveLength(0);
    expect(result.quarantined).toBeDefined();
    expect(result.quarantined!.stage).toBe("synthesize");
  });
});
