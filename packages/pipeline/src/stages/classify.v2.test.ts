import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadTaxonomy, type Study } from "@egm/shared";
import { createModelClient } from "../llm/client.js";
import { createFakeAnthropicClient } from "../llm/testUtils.js";
import { classifyStudies } from "./classify.js";
import { classifyPromptVersion, loadDesignSheetFile } from "./designSheetFile.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const taxonomy = loadTaxonomy(JSON.parse(readFileSync(path.resolve(here, "../../../../taxonomy/taxonomy_v1.json"), "utf8")));
const subject = { modality: "biologic", has_substitutable_alternative: true };

function included(id: string): Study {
  return { id, title: `Study ${id}`, abstract: `Abstract ${id}`, source: "pubmed", source_tier: "indexed", needs_review: false, screen: { include: true, reason: "in" } };
}

const base = { o: ["PER"], conf: 0.9, pop: "adult", geo: "US", ind: "psoriasis" };

describe("classifyStudies with the classification sheet (classify.v2)", () => {
  it("derives the design from observations and keeps all three design fields plus the model's own pick", async () => {
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          classifications: [
            { id: "a", dv: "retrospective cohort, IBM MarketScan commercial claims", rand: "no", syn: "no", mod: "no", src: "claims_or_pbm", fu: "yes", d: "COH", ...base },
            { id: "b", dv: "implementation study", rand: "no", syn: "no", mod: "no", src: "unclear", fu: "unclear", d: "COH", ...base },
          ],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    const designSheet = loadDesignSheetFile(taxonomy);

    const result = await classifyStudies({ studies: [included("a"), included("b")], taxonomy, subject, client, designSheet });

    const a = result.studies.find((s) => s.id === "a")!.classification!;
    expect(a).toMatchObject({
      design: "CLM",
      design_fit: "exact",
      design_rule: "C-04",
      design_model: "COH",
      design_verbatim: "retrospective cohort, IBM MarketScan commercial claims",
    });
    expect(a.design_observations?.data_source).toBe("claims_or_pbm");
    const b = result.studies.find((s) => s.id === "b")!;
    expect(b.classification).toMatchObject({ design: "COH", design_fit: "poor", design_rule: "C-06" });
    expect(b.needs_review).toBe(false); // a poor fit stays in the matrix (FM-3)
    expect(result.sheet_hash).toBe(designSheet.hash);
    // The v2 prompt went out, not v1.
    expect(JSON.stringify(fake.calls[0]!.messages)).toContain("report what the study did, not a code");
  });

  it("without a sheet, the v1 prompt runs and the model's code stands", async () => {
    const fake = createFakeAnthropicClient([
      { text: JSON.stringify({ classifications: [{ id: "a", d: "COH", ...base }] }) },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    const result = await classifyStudies({ studies: [included("a")], taxonomy, subject, client });
    expect(result.studies[0]!.classification?.design).toBe("COH");
    expect(result.studies[0]!.classification?.design_rule).toBeUndefined();
    expect(result.sheet_hash).toBeUndefined();
    expect(JSON.stringify(fake.calls[0]!.messages)).not.toContain("report what the study did, not a code");
  });

  it("EGM_CLASSIFY_PROMPT=v1 is the kill switch; anything else runs v2", () => {
    expect(classifyPromptVersion({ EGM_CLASSIFY_PROMPT: "v1" })).toBe("v1");
    expect(classifyPromptVersion({})).toBe("v2");
  });
});
