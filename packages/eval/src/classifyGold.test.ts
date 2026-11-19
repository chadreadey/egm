/**
 * Two kinds of test, kept apart on purpose:
 *  1. Rule coverage: can the classification sheet EXPRESS every gold design label, given correct
 *     observations? The observations below are hand-read from each gold study's design_verbatim.
 *     This checks the ladder, not any model.
 *  2. Harness: classify-gold wired end to end with a SCRIPTED model (never the network). Its
 *     numbers show the harness works; they are not a measurement of a real classifier.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyDesignSheet, loadDesignSheet, type DesignObservations, type GoldCase } from "@egm/shared";
import { createModelClient, loadDesignSheetFile, type AnthropicMessagesClient } from "@egm/pipeline";
import { classifyGoldCase, summarizeClassifyGold, summarizeRepeats, titleOnlyIndexes, type GoldRecord } from "./classifyGold";
import { defaultTaxonomy } from "./ingest";

const caseDir = new URL("../../../eval/cases/ustekinumab-v0/", import.meta.url);
const gold = JSON.parse(readFileSync(new URL("gold.json", caseDir), "utf8")) as GoldCase;
const records = JSON.parse(readFileSync(new URL("records.json", caseDir), "utf8")) as GoldRecord[];
const taxonomy = defaultTaxonomy();

const trial = { randomized_allocation: "yes", synthesises_published_studies: "no", results_modelled: "no", data_source: "trial_collected", has_followup: "yes" } as const;
const chart = { randomized_allocation: "no", synthesises_published_studies: "no", results_modelled: "no", data_source: "registry_or_ehr", has_followup: "yes" } as const;
const claims = { ...chart, data_source: "claims_or_pbm" } as const;

/** Hand-read from design_verbatim in gold.json, by record id (S01..S20). */
const OBSERVED: Record<string, DesignObservations> = {
  S01: trial, S02: trial, S03: trial, S04: trial, S05: trial, S06: trial, S07: trial,
  S08: chart, // retrospective observational study (EMR)
  S09: chart, // single-centre prospective cohort
  S10: { ...chart, has_followup: "unclear" }, // multicentre study, prospective vs retrospective not stated
  S11: { ...chart, data_source: "unclear", has_followup: "unclear" }, // implementation study
  S12: claims, S13: claims, // US administrative claims; IQVIA PharMetrics Plus
  S14: claims, S15: claims, // "retrospective cohort", IBM MarketScan: the conflation case
  S16: chart, S17: chart, S18: chart,
  S19: { ...chart, synthesises_published_studies: "yes", data_source: "published_literature", has_followup: "no" },
  S20: { ...chart, results_modelled: "yes", data_source: "unclear", has_followup: "no" },
};

/** A scripted model that returns one canned JSON body per call. Never touches the network. */
function scripted(texts: string[]): AnthropicMessagesClient {
  let i = 0;
  return {
    messages: {
      async create(params) {
        const text = texts[i++];
        if (text === undefined) throw new Error("scripted model: no more responses");
        return {
          id: `scripted_${i}`, type: "message", role: "assistant", model: params.model,
          content: [{ type: "text", text, citations: null }], stop_reason: "end_turn", stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null },
        } as Awaited<ReturnType<AnthropicMessagesClient["messages"]["create"]>>;
      },
    },
  };
}

/** What an observation-reading model would emit in classify.v2's compact keys. */
function v2Item(r: GoldRecord, d: string) {
  const o = OBSERVED[r.id]!;
  const g = gold.studies[records.indexOf(r)]!;
  return {
    id: r.id, dv: g.design_verbatim ?? "not stated", rand: o.randomized_allocation, syn: o.synthesises_published_studies,
    mod: o.results_modelled, src: o.data_source, fu: o.has_followup, d,
    o: g.outcomes, conf: 0.9, pop: g.population, geo: g.geography, ind: g.indication,
  };
}

describe("rule coverage: the classification sheet can express every gold design label", () => {
  it("all 20 ustekinumab studies, design and design_fit", () => {
    const sheet = loadDesignSheet(JSON.parse(readFileSync(new URL("../../../taxonomy/classify-sheet_v1.json", import.meta.url), "utf8")), taxonomy);
    const mismatches: string[] = [];
    for (const [i, r] of records.entries()) {
      const g = gold.studies[i]!;
      // The fallback uses the model's own nearest pick; COH stands in for a sensible one.
      const v = applyDesignSheet(sheet, OBSERVED[r.id]!, "COH");
      if (v.design !== g.design || v.fit !== g.design_fit) mismatches.push(`${r.id}: ${v.design}/${v.fit} vs gold ${g.design}/${g.design_fit}`);
    }
    expect(mismatches).toEqual([]);
  });
});

describe("classify-gold harness (scripted model, not a measurement)", () => {
  it("v2: observations through the sheet; a model that misreads 'cohort' as COH is overruled on claims data", async () => {
    // The scripted model picks COH for every observational study, including the claims ones,
    // as a word-driven reader would. The sheet routes the claims studies to CLM anyway.
    const items = records.map((r) => v2Item(r, OBSERVED[r.id]!.randomized_allocation === "yes" ? "RCT" : "COH"));
    const fake = scripted([JSON.stringify({ classifications: items })]);
    const client = createModelClient({ anthropic: fake, model: "scripted" });
    const { run, result } = await classifyGoldCase({ records, gold, taxonomy, client, designSheet: loadDesignSheetFile(taxonomy), batchSize: 40 });

    // The scripted pick is COH for S12-S15 (claims), S19 (review) and S20 (model); rows C-04,
    // C-02 and C-03 overrule all six.
    expect(result.classification.design.correct).toBe(20);
    expect(result.gap_claims.false_gaps).toEqual([]);
    expect(run.prompt_hashes.classify_sheet).toBeDefined();
    expect(summarizeClassifyGold("v2", gold, result, run)).toContain("Gap-claim precision");
  });

  it("v1: the same word-driven picks, taken as the design code, empty the claims column", async () => {
    const items = records.map((r) => {
      const { dv: _dv, rand: _r, syn: _s, mod: _m, src: _src, fu: _fu, ...rest } = v2Item(r, OBSERVED[r.id]!.randomized_allocation === "yes" ? "RCT" : "COH");
      return rest;
    });
    const fake = scripted([JSON.stringify({ classifications: items })]);
    const client = createModelClient({ anthropic: fake, model: "scripted" });
    const { result } = await classifyGoldCase({ records, gold, taxonomy, client, batchSize: 40 });

    const falseGaps = result.gap_claims.false_gaps.map((f) => `${f.outcome}|${f.design}`).sort();
    expect(falseGaps).toEqual(["HCRU|CLM", "PER|CLM"]);
  });
});

describe("summaries that keep noise and input gaps from being read as classifier results", () => {
  it("titleOnlyIndexes lists records with no abstract text, in gold order", () => {
    // records.json leaves PubMed abstracts empty until --fetch-abstracts fills them, so build the
    // post-fetch shape here: text everywhere except two records.
    const fetched = records.map((r, i) => ({ ...r, abstract: i === 8 || i === 10 ? "" : "abstract text" }));
    expect(titleOnlyIndexes(fetched)).toEqual([8, 10]);
    expect(titleOnlyIndexes(fetched.map((r) => ({ ...r, abstract: "x" })))).toEqual([]);
  });

  it("marks a false gap whose only gold evidence is a title-only record, and names those records", async () => {
    // Scripted v1 model drops PRO from S09 (gold-8, the only PRO x COH study) and nothing else.
    const items = records.map((r) => {
      const { dv: _dv, rand: _r, syn: _s, mod: _m, src: _src, fu: _fu, ...rest } = v2Item(r, gold.studies[records.indexOf(r)]!.design);
      return r.id === "S09" ? { ...rest, o: rest.o.filter((o) => o !== "PRO") } : rest;
    });
    const fake = scripted([JSON.stringify({ classifications: items })]);
    const client = createModelClient({ anthropic: fake, model: "scripted" });
    const { run, result } = await classifyGoldCase({ records, gold, taxonomy, client, batchSize: 40 });
    expect(result.gap_claims.false_gaps.map((f) => `${f.outcome}|${f.design}`)).toEqual(["PRO|COH"]);

    const marked = summarizeClassifyGold("t", gold, result, run, { titleOnlyIndexes: [8] });
    expect(marked).toContain("PRO|COH [title-only evidence]");
    expect(marked).toContain(`Classified from title only (no abstract text in records.json): ${gold.studies[8]!.ref}`);

    const unmarked = summarizeClassifyGold("t", gold, result, run, { titleOnlyIndexes: [] });
    expect(unmarked).toContain("False gaps: PRO|COH\n");
    expect(unmarked).not.toContain("title-only");
  });

  it("summarizeRepeats separates cells that fail in every run from cells that only fail sometimes", async () => {
    const perfect = records.map((r) => {
      const { dv: _dv, rand: _r, syn: _s, mod: _m, src: _src, fu: _fu, ...rest } = v2Item(r, gold.studies[records.indexOf(r)]!.design);
      return rest;
    });
    const dropPro = perfect.map((it) => (it.id === "S09" ? { ...it, o: it.o.filter((o) => o !== "PRO") } : it));
    // HCRU x CLM holds exactly two gold studies (S12, S13); retagging both as PER only empties it
    // (an empty outcome list would fail the batch schema and quarantine the whole batch).
    const dropProAndHcru = dropPro.map((it) => (it.id === "S12" || it.id === "S13" ? { ...it, o: ["PER"] } : it));
    const results = [];
    for (const items of [dropPro, dropProAndHcru]) {
      const client = createModelClient({ anthropic: scripted([JSON.stringify({ classifications: items })]), model: "scripted" });
      results.push((await classifyGoldCase({ records, gold, taxonomy, client, batchSize: 40 })).result);
    }
    const text = summarizeRepeats("arm", results);
    expect(text).toContain("2 runs");
    expect(text).toContain("Design accuracy across runs: 20-20 of 20 correct");
    expect(text).toContain("False gaps in every run: PRO|COH");
    expect(text).toContain("False gaps in some runs only (run-to-run noise, not a prompt effect): HCRU|CLM");
    expect(summarizeRepeats("arm", results.slice(0, 1))).toBe("");
  });
});
