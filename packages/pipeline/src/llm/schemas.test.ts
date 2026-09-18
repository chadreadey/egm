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
  const valid = { id: "s1", record_type: "study", human_subjects: "yes", drug_role: "intervention", evidence_type: "cohort", results: "reported" };

  it("accepts a batch of observations", () => {
    expect(schema.safeParse({ observations: [valid] }).success).toBe(true);
  });

  it("accepts unclear on every observation field", () => {
    const allUnclear = { id: "s1", record_type: "unclear", human_subjects: "unclear", drug_role: "unclear", evidence_type: "unclear", results: "unclear" };
    expect(schema.safeParse({ observations: [allUnclear] }).success).toBe(true);
  });

  it("rejects a value outside a field's closed enum", () => {
    expect(schema.safeParse({ observations: [{ ...valid, evidence_type: "rct" }] }).success).toBe(false);
  });

  it("rejects a missing field", () => {
    const { results: _drop, ...missing } = valid;
    expect(schema.safeParse({ observations: [missing] }).success).toBe(false);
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
  const gap = { q: "q", why: "why", d: "d" };

  it("requires exactly as many gaps as candidates", () => {
    const one = synthesizeSchema(1);
    expect(one.safeParse({ gaps: [gap] }).success).toBe(true);
    expect(one.safeParse({ gaps: [gap, gap] }).success).toBe(false);

    const three = synthesizeSchema(3);
    expect(three.safeParse({ gaps: [gap, gap, gap] }).success).toBe(true);
    expect(three.safeParse({ gaps: [gap, gap] }).success).toBe(false);
  });

  it("refuses a zero candidate count — the caller skips the call instead", () => {
    expect(() => synthesizeSchema(0)).toThrow(/skip the call/);
  });
});
