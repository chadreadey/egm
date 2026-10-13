import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Matrix, Study, Taxonomy } from "@egm/shared";
import { createModelClient } from "../llm/client.js";
import { createFakeAnthropicClient } from "../llm/testUtils.js";
import { loadPrompt } from "./promptLoader.js";
import { MAX_UNSCREENED_SHARE_FOR_NARRATIVES, synthesize, type EvidenceBase } from "./synthesize.js";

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

  it("the synthesize.v3.md prompt itself states the free-public-data constraint (ADR-015)", () => {
    const { text } = loadPrompt("synthesize.v3.md", { gap_candidates: "", evidence_base: "", study_titles: "", analyst_note: "" });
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
    // "Nothing to narrate" is a complete answer, not a suppressed one (see the incomplete-corpus
    // cases below) — provenance has to be able to tell the two apart.
    expect(result.skip_reason).toBe("no_candidates");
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

  // The motivating production run: 57 candidates, three quarantined screening batches, 36 records
  // never read, a map built from 9 studies — and three confident payer-gap narratives, including
  // "no claims-based evidence exists for verapamil's real-world effectiveness". These cases fix
  // the boundary between a claim of absence the corpus supports and one it does not.
  describe("evidence base completeness", () => {
    /** 100 candidates makes the boundary exact for any threshold expressible in whole percent,
     * so these cases stay honest if the domain partner re-rules the provisional number. */
    const AT_THRESHOLD = Math.round(MAX_UNSCREENED_SHARE_FOR_NARRATIVES * 100);

    function evidenceBase(unscreened: number, candidates = 100): EvidenceBase {
      return {
        candidates_count: candidates,
        included_count: candidates - unscreened,
        parked_count: 0,
        unscreened_count: unscreened,
      };
    }

    const threeGaps = {
      text: JSON.stringify({
        gaps: [
          { q: "q1", why: "w1", d: "Survey of prescribers." },
          { q: "q2", why: "w2", d: "Chart review at a single practice site." },
          { q: "q3", why: "w3", d: "MEPS analysis." },
        ],
      }),
    };

    it("refuses to narrate any gap, with no model call, when the unscreened share is past the threshold", async () => {
      const fake = createFakeAnthropicClient([]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });
      // The real run's shape: 36 of 57 candidates never screened.
      const base: EvidenceBase = { candidates_count: 57, included_count: 9, parked_count: 3, unscreened_count: 36 };

      const result = await synthesize({ matrix, studies, taxonomy: taxonomyV1, client, evidenceBase: base });

      expect(fake.calls).toHaveLength(0);
      expect(result.gaps).toEqual([]);
      // The gaps were found and counted — only the prose is withheld.
      expect(result.candidate_count).toBe(3);
      expect(result.skipped).toBe(true);
      expect(result.skip_reason).toBe("evidence_base_incomplete");
      // No call, so no prompt hash — same rule as the no-candidates skip; `skip_reason` is what
      // separates a map with no gaps from a map whose gaps were suppressed.
      expect(result.prompt_hash).toBeUndefined();
      // The evidence for the suppression travels with the result.
      expect(result.evidence_base).toEqual(base);
      expect(result.quarantined).toBeUndefined();
    });

    it("still narrates when the unscreened share sits exactly at the threshold", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const result = await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: evidenceBase(AT_THRESHOLD),
      });

      expect(fake.calls).toHaveLength(1);
      expect(result.gaps).toHaveLength(3);
      expect(result.skip_reason).toBeUndefined();
      expect(result.prompt_hash).toBeDefined();
      expect(result.evidence_base).toEqual(evidenceBase(AT_THRESHOLD));
    });

    it("suppresses when the unscreened share is one record past the threshold", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const result = await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: evidenceBase(AT_THRESHOLD + 1),
      });

      expect(fake.calls).toHaveLength(0);
      expect(result.skip_reason).toBe("evidence_base_incomplete");
    });

    it("sends the shortfall into the prompt, marked INCOMPLETE, when the corpus is short but under the threshold", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: evidenceBase(AT_THRESHOLD),
      });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toContain("INCOMPLETE");
      expect(sentUser).toContain(`${AT_THRESHOLD} of 100 candidate records`);
      expect(sentUser).toMatch(/never screened/);
      // The instruction the shortfall has to trigger.
      expect(sentUser).toMatch(/absence MUST be\s+qualified/);
    });

    it("marks the prompt COMPLETE only when retrieval was whole and every retrieved candidate was screened", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: { ...evidenceBase(0), retrieval: { capped_queries: 0, beyond_cap_count: 0, unread_count: 0 } },
      });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toContain("COMPLETE — every matched record was retrieved and every retrieved record was screened");
      expect(sentUser).not.toContain("INCOMPLETE —");
      expect(sentUser).not.toContain("UNREPORTED —");
    });

    it("marks the prompt INCOMPLETE when retrieval was capped, even though every retrieved record was screened", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      // The tamoxifen run's shape: ClinicalTrials.gov matched 808, the cap fetched 300.
      const result = await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: { ...evidenceBase(0), retrieval: { capped_queries: 1, beyond_cap_count: 508, unread_count: 0 } },
      });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toContain("INCOMPLETE — every retrieved record was screened, but not every matched record was retrieved");
      expect(sentUser).toContain("up to 508 matched records");
      expect(sentUser).not.toMatch(/screening batch failed/);
      // A cap qualifies absence language; it never withholds the narratives.
      expect(result.gaps).toHaveLength(3);
      expect(result.skip_reason).toBeUndefined();
    });

    it("marks the prompt UNREPORTED, never COMPLETE, when retrieval coverage is unknown", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      await synthesize({ matrix, studies, taxonomy: taxonomyV1, client, evidenceBase: evidenceBase(0) });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toContain("UNREPORTED — every retrieved record was screened, but retrieval coverage was not reported");
      expect(sentUser).not.toContain("COMPLETE — every matched");
    });

    it("names both shortfalls when screening and retrieval were both short", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: { ...evidenceBase(AT_THRESHOLD), retrieval: { capped_queries: 2, beyond_cap_count: 40, unread_count: 3 } },
      });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toMatch(/never\s+screened/);
      expect(sentUser).toContain("2 queries matched more records than the retrieval cap");
      expect(sentUser).toContain("3 matched records could not be read from the source");
    });

    it("never lets a role-scoped map claim plain absence, and names the scope in the prompt", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const result = await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: {
          ...evidenceBase(0),
          retrieval: { capped_queries: 0, beyond_cap_count: 0, unread_count: 0 },
          scope: { drug_roles: ["comparator", "one_arm_of_many"], excluded_count: 12 },
        },
      });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).not.toMatch(/^COMPLETE —/m);
      expect(sentUser).toContain("INCOMPLETE — every matched record was retrieved and screened, but this map is restricted by drug role");
      expect(sentUser).toContain("only records where the drug's role is comparator, one_arm_of_many");
      expect(sentUser).toContain("12 screened records were excluded for another drug role");
      expect(sentUser).toMatch(/every sentence about absence must name this scope/i);
      // A scope qualifies absence language; it never withholds the narratives.
      expect(result.gaps).toHaveLength(3);
    });

    it("states the role scope alongside a retrieval shortfall", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: {
          ...evidenceBase(0),
          retrieval: { capped_queries: 1, beyond_cap_count: 508, unread_count: 0 },
          scope: { drug_roles: ["comparator"], excluded_count: 1 },
        },
      });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toContain("up to 508 matched records");
      expect(sentUser).toContain("1 screened record was excluded for another drug role");
    });

    it("treats an absent evidence-base summary as UNREPORTED rather than complete, and still calls", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const result = await synthesize({ matrix, studies, taxonomy: taxonomyV1, client });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toContain("UNREPORTED");
      // "We were not told" is not evidence that the corpus is incomplete, so it cannot suppress.
      expect(result.gaps).toHaveLength(3);
      expect(result.evidence_base).toBeUndefined();
    });

    it("the synthesize.v3.md prompt forbids unqualified absence language over an incomplete corpus", () => {
      const { text } = loadPrompt("synthesize.v3.md", { gap_candidates: "", evidence_base: "", study_titles: "", analyst_note: "" });
      expect(text).toContain("## How complete this evidence base is");
      expect(text).toContain('NEVER "no claims-based evidence exists for X"');
      expect(text).toMatch(/An unqualified absence claim over an incomplete corpus is a FAILED\s+OUTPUT/);
    });
  });
});
