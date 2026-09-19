import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { salvageJsonArray, salvageValidatedPrefix, unwrapJsonCodeFence } from "./salvage.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, "../../fixtures/llm");

describe("salvageJsonArray", () => {
  it("recovers all complete records and drops the truncated trailing fragment", () => {
    const truncated = readFileSync(path.join(fixturesDir, "classify-truncated.txt"), "utf8");
    const recovered = salvageJsonArray(truncated, "classifications");
    // Fixture has 5 records started; the 5th ("s5") is cut mid-object -> N-1 = 4 recovered.
    expect(recovered).toHaveLength(4);
    expect(recovered.map((r) => (r as { id: string }).id)).toEqual(["s1", "s2", "s3", "s4"]);
  });

  it("handles nested braces and strings containing braces/quotes", () => {
    const text = String.raw`{"decisions":[{"id":"a","reason":"has a { brace } and \"quote\""},{"id":"b","reason":"fi`;
    const recovered = salvageJsonArray(text, "decisions");
    expect(recovered).toEqual([{ id: "a", reason: 'has a { brace } and "quote"' }]);
  });

  it("returns an empty array when the array key is not found", () => {
    expect(salvageJsonArray(`{"other":[{"id":"a"}]}`, "decisions")).toEqual([]);
  });

  it("returns all records when the array is actually complete", () => {
    const text = `{"gaps":[{"q":"a"},{"q":"b"}]}`;
    expect(salvageJsonArray(text, "gaps")).toEqual([{ q: "a" }, { q: "b" }]);
  });

  it("returns an empty array when the array is truncated before any complete object", () => {
    const text = `{"decisions":[{"id":"a","inc`;
    expect(salvageJsonArray(text, "decisions")).toEqual([]);
  });

  it("stops at a brace-balanced but invalid JSON object instead of skipping it, so positions never shift", () => {
    const text = `{"gaps":[{"q":"a"},{"q":"b",},{"q":"c"}]}`;
    expect(salvageJsonArray(text, "gaps")).toEqual([{ q: "a" }]);
  });
});

describe("salvageValidatedPrefix", () => {
  const item = z.object({ q: z.string() });

  it("keeps the contiguous prefix of schema-valid items and says where it stopped", () => {
    const text = `{"gaps":[{"q":"a"},{"q":1},{"q":"c"},{"q":"d`;
    const result = salvageValidatedPrefix(text, "gaps", item);
    expect(result.items).toEqual([{ q: "a" }]);
    expect(result.stoppedAt?.index).toBe(1);
  });

  it("returns every recovered item when all are valid", () => {
    expect(salvageValidatedPrefix(`{"gaps":[{"q":"a"},{"q":"b"},{"q"`, "gaps", item)).toEqual({ items: [{ q: "a" }, { q: "b" }] });
  });
});

describe("unwrapJsonCodeFence", () => {
  it("unwraps the exact production shape: ```json around a complete batch object", () => {
    const text = '```json\n{"observations":[{"id":"s1"}]}\n```';
    expect(unwrapJsonCodeFence(text)).toBe('{"observations":[{"id":"s1"}]}');
  });

  it("unwraps a bare ``` fence", () => {
    expect(unwrapJsonCodeFence('```\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it("ignores prose before and after the fence", () => {
    const text = 'Here you go:\n\n```json\n{"a":1}\n```\n\nHope that helps!';
    expect(unwrapJsonCodeFence(text)).toBe('{"a":1}');
  });

  it("returns the remainder when the closing fence never arrives (a truncated fenced response)", () => {
    expect(unwrapJsonCodeFence('```json\n{"observations":[{"id":"s1"},{"id":"s2","rec')).toBe(
      '{"observations":[{"id":"s1"},{"id":"s2","rec',
    );
  });

  it("tolerates leading whitespace, an indented fence, and blank lines inside the block", () => {
    expect(unwrapJsonCodeFence('\n\n   ```json\n\n  {"a":1}\n\n   ```\n')).toBe('{"a":1}');
  });

  it("returns null when there is no fence, so the caller parses the text as it stands", () => {
    expect(unwrapJsonCodeFence('{"a":1}')).toBeNull();
    expect(unwrapJsonCodeFence("plain prose with a single ` backtick")).toBeNull();
  });

  it("returns null for an empty fenced block rather than an empty string", () => {
    expect(unwrapJsonCodeFence("```json\n\n```")).toBeNull();
  });

  it("unwraps only — it never repairs the JSON inside", () => {
    expect(unwrapJsonCodeFence('```json\n{"a":1,,}\n```')).toBe('{"a":1,,}');
  });
});
