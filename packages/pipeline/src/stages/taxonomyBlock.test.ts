import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Taxonomy } from "@egm/shared";
import { renderTaxonomyBlock } from "./taxonomyBlock.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const taxonomyV1: Taxonomy = JSON.parse(
  readFileSync(path.resolve(here, "../../../../taxonomy/taxonomy_v1.json"), "utf8"),
);

describe("renderTaxonomyBlock", () => {
  it("includes every applicable outcome's definition verbatim, for a biologic subject", () => {
    const block = renderTaxonomyBlock(taxonomyV1, { modality: "biologic", has_substitutable_alternative: true });

    for (const outcome of taxonomyV1.outcomes) {
      expect(block).toContain(outcome.code);
      expect(block).toContain(outcome.definition);
      if (outcome.boundary !== undefined) expect(block).toContain(outcome.boundary);
    }
    // All 8 v1 rows apply to a biologic with a substitutable alternative.
    expect(block).toContain("IMM");
    expect(block).toContain("SWB");
  });

  it("omits rows inapplicable to a small-molecule subject (IMM, SWB) and keeps their definitions out entirely", () => {
    const smallMoleculeSubject = { modality: "small_molecule" };
    const block = renderTaxonomyBlock(taxonomyV1, smallMoleculeSubject);

    const imm = taxonomyV1.outcomes.find((o) => o.code === "IMM")!;
    const swb = taxonomyV1.outcomes.find((o) => o.code === "SWB")!;

    // Other applicable rows' boundary prose legitimately mentions "IMM"/"SWB" as bare words
    // (e.g. SAF's boundary routes antibody endpoints to IMM) — the real claim under test is
    // that IMM/SWB's OWN row entry and definition text are absent, not that the substring never
    // appears anywhere in the block.
    expect(block).not.toContain("- IMM —");
    expect(block).not.toContain(imm.definition);
    expect(block).not.toContain("- SWB —");
    expect(block).not.toContain(swb.definition);

    // Rows that apply to everything ("all") are still present, verbatim.
    const eff = taxonomyV1.outcomes.find((o) => o.code === "EFF")!;
    expect(block).toContain(eff.definition);
  });

  it("always renders every design column, regardless of subject", () => {
    const block = renderTaxonomyBlock(taxonomyV1, { modality: "small_molecule" });
    for (const design of taxonomyV1.designs) {
      expect(block).toContain(design.code);
      expect(block).toContain(design.definition);
    }
  });
});
