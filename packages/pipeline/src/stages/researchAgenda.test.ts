import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Study, Taxonomy } from "@egm/shared";
import { createModelClient } from "../llm/client.js";
import { createFakeAnthropicClient } from "../llm/testUtils.js";
import { mineResearchAgenda } from "./researchAgenda.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const taxonomyV1: Taxonomy = JSON.parse(
  readFileSync(path.resolve(here, "../../../../taxonomy/taxonomy_v1.json"), "utf8"),
);

function slrStudy(id: string, abstract: string): Study {
  return {
    id,
    title: `Review ${id}`,
    abstract,
    source: "pubmed",
    source_tier: "indexed",
    needs_review: false,
    screen: { include: true, reason: "SLR in scope" },
    classification: { design: "SLR", outcomes: ["EFF"], population: "adult", geography: "US", indication: "UC" },
  };
}

describe("mineResearchAgenda", () => {
  it("keeps a verbatim quote found in the source abstract", async () => {
    const abstract =
      "This review pooled 12 studies. Future research should examine long-term persistence in pediatric populations.";
    const study = slrStudy("r1", abstract);
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          items: [
            {
              quote: "Future research should examine long-term persistence in pediatric populations.",
              section: "future_research",
            },
          ],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await mineResearchAgenda({ studies: [study], taxonomy: taxonomyV1, client });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.study_id).toBe("r1");
    expect(result.items[0]!.quote).toBe(
      "Future research should examine long-term persistence in pediatric populations.",
    );
    expect(result.items[0]!.section).toBe("future_research");
  });

  it("drops a quote the model invents that is not a substring of the source text", async () => {
    const abstract = "This review pooled 12 studies with no explicit future-research statement.";
    const study = slrStudy("r2", abstract);
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          items: [
            { quote: "Future studies should investigate long-term safety in a randomized design.", section: "future_research" },
          ],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await mineResearchAgenda({ studies: [study], taxonomy: taxonomyV1, client });

    expect(result.items).toHaveLength(0);
  });

  it("returns an empty list without complaint when the fake itself reports none", async () => {
    const study = slrStudy("r3", "A review with nothing further to say.");
    const fake = createFakeAnthropicClient([{ text: JSON.stringify({ items: [] }) }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await mineResearchAgenda({ studies: [study], taxonomy: taxonomyV1, client });

    expect(result.items).toHaveLength(0);
    expect(result.quarantined).toHaveLength(0);
  });

  it("only mines studies classified into a review design (SLR), skipping RCTs/cohorts", async () => {
    const rct: Study = {
      id: "rct1",
      title: "An RCT",
      abstract: "Future research should do more trials.",
      source: "pubmed",
      source_tier: "indexed",
      needs_review: false,
      screen: { include: true, reason: "in scope" },
      classification: { design: "RCT", outcomes: ["EFF"], population: "adult", geography: "US", indication: "UC" },
    };
    const fake = createFakeAnthropicClient([]); // must never be called for the RCT
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await mineResearchAgenda({ studies: [rct], taxonomy: taxonomyV1, client });

    expect(fake.calls).toHaveLength(0);
    expect(result.items).toHaveLength(0);
  });

  it("quarantines a study whose response is invalid twice, without throwing", async () => {
    const study = slrStudy("r4", "Some abstract text.");
    const fake = createFakeAnthropicClient([{ text: "not json" }, { text: "still not json" }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await mineResearchAgenda({ studies: [study], taxonomy: taxonomyV1, client });

    expect(result.items).toHaveLength(0);
    expect(result.quarantined).toHaveLength(1);
    expect(result.quarantined[0]!.stage).toBe("research_agenda");
    expect(result.quarantined[0]!.record_ids).toEqual(["r4"]);
  });
});
