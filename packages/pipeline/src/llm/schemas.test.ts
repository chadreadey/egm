import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Taxonomy } from "@egm/shared";
import { classifyBatchSchema, screenBatchSchema, synthesizeSchema } from "./schemas.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const taxonomyV1: Taxonomy = JSON.parse(
  readFileSync(path.resolve(here, "../../../../taxonomy/taxonomy_v1.json"), "utf8"),
);
const tinyTaxonomy: Taxonomy = JSON.parse(
  readFileSync(path.resolve(here, "../../fixtures/llm/tiny-taxonomy.json"), "utf8"),
);

describe("screenBatchSchema", () => {
  const schema = screenBatchSchema();

  it("accepts a valid batch", () => {
    const result = schema.safeParse({
      decisions: [{ id: "s1", include: true, reason: "RCT in scope" }],
    });
    expect(result.success).toBe(true);
  });

  it("rejects a reason longer than 120 chars", () => {
    const result = schema.safeParse({
      decisions: [{ id: "s1", include: true, reason: "x".repeat(121) }],
    });
    expect(result.success).toBe(false);
  });
});

describe("classifyBatchSchema", () => {
  it("validates design/outcome enums against the loaded taxonomy_v1.json codes", () => {
    const schema = classifyBatchSchema(taxonomyV1);
    const validDesign = taxonomyV1.designs[0]!.code;
    const validOutcome = taxonomyV1.outcomes[0]!.code;

    const ok = schema.safeParse({
      classifications: [
        { id: "s1", d: validDesign, o: [validOutcome], pop: "adult", geo: "US", ind: "UC" },
      ],
    });
    expect(ok.success).toBe(true);

    const bad = schema.safeParse({
      classifications: [
        { id: "s1", d: "NOT_A_REAL_DESIGN_CODE", o: [validOutcome], pop: "adult", geo: "US", ind: "UC" },
      ],
    });
    expect(bad.success).toBe(false);
  });

  it("uses the loaded taxonomy's own codes, not a hardcoded list — a tiny taxonomy with", () => {
    // different codes accepts ITS codes and rejects taxonomy_v1's codes.
    const schema = classifyBatchSchema(tinyTaxonomy);

    const ok = schema.safeParse({
      classifications: [{ id: "s1", d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "x" }],
    });
    expect(ok.success).toBe(true);

    const usesV1CodeInstead = schema.safeParse({
      classifications: [
        { id: "s1", d: taxonomyV1.designs[0]!.code, o: [taxonomyV1.outcomes[0]!.code], pop: "adult", geo: "US", ind: "x" },
      ],
    });
    expect(usesV1CodeInstead.success).toBe(false);
  });

  it("rejects an empty outcomes array (o[] must be non-empty)", () => {
    const schema = classifyBatchSchema(tinyTaxonomy);
    const result = schema.safeParse({
      classifications: [{ id: "s1", d: "DESIGN_A", o: [], pop: "adult", geo: "US", ind: "x" }],
    });
    expect(result.success).toBe(false);
  });

  it("makes conf optional", () => {
    const schema = classifyBatchSchema(tinyTaxonomy);
    const result = schema.safeParse({
      classifications: [{ id: "s1", d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "x" }],
    });
    expect(result.success).toBe(true);
  });
});

describe("synthesizeSchema", () => {
  it("requires exactly 3 gaps", () => {
    const schema = synthesizeSchema();
    const gap = { q: "q", why: "why", d: "d" };

    expect(schema.safeParse({ gaps: [gap, gap, gap] }).success).toBe(true);
    expect(schema.safeParse({ gaps: [gap, gap] }).success).toBe(false);
    expect(schema.safeParse({ gaps: [gap, gap, gap, gap] }).success).toBe(false);
  });
});
