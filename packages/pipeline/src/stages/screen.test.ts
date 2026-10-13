import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Study, Taxonomy } from "@egm/shared";
import { createModelClient } from "../llm/client.js";
import { ProviderApiError } from "../llm/providerError.js";
import { createFakeAnthropicClient, screenObservation } from "../llm/testUtils.js";
import { screenStudies } from "./screen.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, "../../fixtures/stages");
const taxonomyV1: Taxonomy = JSON.parse(
  readFileSync(path.resolve(here, "../../../../taxonomy/taxonomy_v1.json"), "utf8"),
);

const studies20: Study[] = JSON.parse(readFileSync(path.join(fixturesDir, "screen-20-studies.json"), "utf8"));
const observations20 = JSON.parse(readFileSync(path.join(fixturesDir, "screen-20-observations.json"), "utf8"));

describe("screenStudies", () => {
  it("applies the run's drug-role scope to the model's observations", async () => {
    const [a, b] = [studies20[0]!, studies20[1]!];
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          observations: [screenObservation(a.id, { drug_role: "comparator" }), screenObservation(b.id, { drug_role: "intervention" })],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await screenStudies({
      studies: [a, b],
      synonyms: ["ustekinumab"],
      taxonomy: taxonomyV1,
      client,
      batchSize: 5,
      concurrency: 1,
      scope: { drug_roles: ["comparator"] },
    });

    const byId = new Map(result.studies.map((s) => [s.id, s]));
    expect(byId.get(a.id)!.screen).toMatchObject({ include: true, rule: "S-99" });
    expect(byId.get(b.id)!.screen).toMatchObject({ include: false, rule: "S-08" });
    // The observation is kept, so the verdict can be re-derived under a different scope.
    expect(byId.get(b.id)!.screen!.observations!.drug_role).toBe("intervention");
    expect(result.sheet_version).toBe("screen-sheet.provisional.1");
  });

  it("screens a 20-study batch: 15 included, 5 excluded, every reason <= 120 chars", async () => {
    const fake = createFakeAnthropicClient([{ text: JSON.stringify(observations20) }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await screenStudies({
      studies: studies20,
      synonyms: ["ustekinumab", "Stelara"],
      taxonomy: taxonomyV1,
      client,
      batchSize: 20,
      concurrency: 1,
    });

    expect(result.studies).toHaveLength(20);
    const included = result.studies.filter((s) => s.screen?.include === true);
    const excluded = result.studies.filter((s) => s.screen?.include === false);
    expect(included).toHaveLength(15);
    expect(excluded).toHaveLength(5);
    for (const s of result.studies) {
      expect(s.screen).toBeDefined();
      expect(s.screen!.reason.length).toBeLessThanOrEqual(120);
      expect(s.needs_review).toBe(false);
    }
    expect(result.quarantined).toHaveLength(0);
  });

  it("injects the synonym list into the rendered prompt", async () => {
    const fake = createFakeAnthropicClient([{ text: JSON.stringify({ observations: [] }) }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    await screenStudies({
      studies: [studies20[0]!],
      synonyms: ["ustekinumab", "Stelara", "biosimilar-ustekinumab"],
      taxonomy: taxonomyV1,
      client,
      batchSize: 5,
      concurrency: 1,
    });

    const sentUser = String(fake.calls[0]!.messages[0]!.content);
    expect(sentUser).toContain("ustekinumab");
    expect(sentUser).toContain("biosimilar-ustekinumab");
  });

  it("quarantines a batch that fails validation twice: all its records needs_review, one quarantined_batches entry, other batches unaffected", async () => {
    // batchSize 3 over 6 studies -> 2 batches. concurrency:1 keeps the fake's queue order
    // aligned with (batch 1 attempt 1, batch 1 attempt 2, batch 2 attempt 1).
    const six = studies20.slice(0, 6);
    const fake = createFakeAnthropicClient([
      { text: "not json at all" },
      { text: "still not json" },
      { text: JSON.stringify({ observations: six.slice(3).map((s) => screenObservation(s.id)) }) },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await screenStudies({
      studies: six,
      synonyms: ["ustekinumab"],
      taxonomy: taxonomyV1,
      client,
      batchSize: 3,
      concurrency: 1,
    });

    expect(result.quarantined).toHaveLength(1);
    expect(result.quarantined[0]!.stage).toBe("screen");
    expect(result.quarantined[0]!.record_ids.sort()).toEqual(["s1", "s2", "s3"]);

    const firstBatch = result.studies.filter((s) => ["s1", "s2", "s3"].includes(s.id));
    for (const s of firstBatch) {
      expect(s.needs_review).toBe(true);
      expect(s.screen).toBeUndefined();
    }
    const secondBatch = result.studies.filter((s) => ["s4", "s5", "s6"].includes(s.id));
    for (const s of secondBatch) {
      expect(s.needs_review).toBe(false);
      expect(s.screen?.include).toBe(true);
    }
  });

  it("splits a batch that comes back requestTooLarge (413) in half and retries both halves — no quarantine", async () => {
    const four = studies20.slice(0, 4);
    const tooLarge = () => new ProviderApiError("too large", { class: "request_too_large" });
    // batch of 4 -> 413 -> split into [2,2] -> each half succeeds.
    const fake = createFakeAnthropicClient([
      { error: tooLarge() },
      { text: JSON.stringify({ observations: four.slice(0, 2).map((s) => screenObservation(s.id)) }) },
      { text: JSON.stringify({ observations: four.slice(2).map((s) => screenObservation(s.id, { human_subjects: "no" })) }) },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await screenStudies({
      studies: four,
      synonyms: ["ustekinumab"],
      taxonomy: taxonomyV1,
      client,
      batchSize: 4,
      concurrency: 1,
    });

    expect(fake.calls).toHaveLength(3);
    expect(result.quarantined).toHaveLength(0);
    expect(result.studies.every((s) => s.screen !== undefined)).toBe(true);
    expect(result.studies.every((s) => s.needs_review === false)).toBe(true);
  });

  it("quarantines a single record that is still requestTooLarge on its own, with a clear message", async () => {
    const one = [studies20[0]!];
    const tooLarge = () => new ProviderApiError("too large", { class: "request_too_large" });
    const fake = createFakeAnthropicClient([{ error: tooLarge() }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await screenStudies({
      studies: one,
      synonyms: ["ustekinumab"],
      taxonomy: taxonomyV1,
      client,
      batchSize: 1,
      concurrency: 1,
    });

    expect(result.quarantined).toHaveLength(1);
    expect(result.quarantined[0]!.record_ids).toEqual([one[0]!.id]);
    expect(result.quarantined[0]!.message).toMatch(/too large.*cannot be split further/i);
    expect(result.studies[0]!.needs_review).toBe(true);
  });

  it("decides inclusion from observations via the sheet, and records rule, observations, and review reasons", async () => {
    const four = studies20.slice(0, 4);
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          observations: [
            screenObservation("s1"),
            screenObservation("s2", { record_type: "notice" }),
            screenObservation("s3", { evidence_type: "unclear" }),
            // s4 omitted: the model returned nothing for it.
          ],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await screenStudies({ studies: four, synonyms: ["ustekinumab"], taxonomy: taxonomyV1, client, batchSize: 4, concurrency: 1 });
    const [s1, s2, s3, s4] = result.studies;

    expect(s1!.screen).toMatchObject({ include: true, rule: "S-99", observations: { evidence_type: "trial_randomized" } });
    expect(s1!.needs_review).toBe(false);

    expect(s2!.screen).toMatchObject({ include: false, rule: "S-01" });
    expect(s2!.needs_review).toBe(false);

    // Unclear routes to review: kept in (never silently excluded) but parked out of the matrix.
    expect(s3!.screen).toMatchObject({ include: true, rule: "S-07" });
    expect(s3!.needs_review).toBe(true);
    expect(s3!.review_reason).toMatch(/evidence_type unclear/);

    expect(s4!.screen).toBeUndefined();
    expect(s4!.needs_review).toBe(true);
    expect(s4!.review_reason).toMatch(/no observations/);
    expect(result.sheet_version).toBeDefined();
  });

  it("sends a prompt that asks for observations, never an include/exclude verdict or free-text reason", async () => {
    const fake = createFakeAnthropicClient([{ text: JSON.stringify({ observations: [screenObservation("s1")] }) }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    await screenStudies({ studies: [studies20[0]!], synonyms: ["ustekinumab"], taxonomy: taxonomyV1, client, batchSize: 1, concurrency: 1 });

    const sentUser = String(fake.calls[0]!.messages[0]!.content);
    expect(sentUser).toContain('"observations"');
    expect(sentUser).not.toMatch(/"include"|"reason"/);
  });

  describe("onProgress", () => {
    it("emits one progress event per batch, ending at total/total (20 records, batch size 4 -> 5 events)", async () => {
      const twenty = studies20;
      const responses = Array.from({ length: 5 }, (_, i) =>
        ({ text: JSON.stringify({ observations: twenty.slice(i * 4, i * 4 + 4).map((s) => screenObservation(s.id)) }) }),
      );
      const fake = createFakeAnthropicClient(responses);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const progress: Array<{ done: number; total: number }> = [];
      const result = await screenStudies({
        studies: twenty,
        synonyms: ["ustekinumab"],
        taxonomy: taxonomyV1,
        client,
        batchSize: 4,
        concurrency: 1,
        onProgress: (p) => progress.push(p),
      });

      expect(result.quarantined).toHaveLength(0);
      expect(progress).toHaveLength(5);
      expect(progress.every((p) => p.total === 20)).toBe(true);
      expect(progress.map((p) => p.done)).toEqual([4, 8, 12, 16, 20]);
      expect(progress[progress.length - 1]).toEqual({ done: 20, total: 20 });
    });

    it("still reaches total when a batch is split by a requestTooLarge (413) retry", async () => {
      const four = studies20.slice(0, 4);
      const tooLarge = () => new ProviderApiError("too large", { class: "request_too_large" });
      const fake = createFakeAnthropicClient([
        { error: tooLarge() },
        { text: JSON.stringify({ observations: four.slice(0, 2).map((s) => screenObservation(s.id)) }) },
        { text: JSON.stringify({ observations: four.slice(2).map((s) => screenObservation(s.id, { human_subjects: "no" })) }) },
      ]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const progress: Array<{ done: number; total: number }> = [];
      const result = await screenStudies({
        studies: four,
        synonyms: ["ustekinumab"],
        taxonomy: taxonomyV1,
        client,
        batchSize: 4,
        concurrency: 1,
        onProgress: (p) => progress.push(p),
      });

      expect(result.quarantined).toHaveLength(0);
      // Only the two terminal (split) leaves report — never the original batch of 4 — but done
      // still climbs smoothly to the true total.
      expect(progress).toHaveLength(2);
      expect(progress.every((p) => p.total === 4)).toBe(true);
      expect(progress[progress.length - 1]).toEqual({ done: 4, total: 4 });
    });

    it("still advances done for a quarantined batch", async () => {
      const six = studies20.slice(0, 6);
      const fake = createFakeAnthropicClient([
        { text: "not json at all" },
        { text: "still not json" },
        { text: JSON.stringify({ observations: six.slice(3).map((s) => screenObservation(s.id)) }) },
      ]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const progress: Array<{ done: number; total: number }> = [];
      const result = await screenStudies({
        studies: six,
        synonyms: ["ustekinumab"],
        taxonomy: taxonomyV1,
        client,
        batchSize: 3,
        concurrency: 1,
        onProgress: (p) => progress.push(p),
      });

      expect(result.quarantined).toHaveLength(1);
      expect(progress).toHaveLength(2);
      expect(progress[0]).toEqual({ done: 3, total: 6 });
      expect(progress[1]).toEqual({ done: 6, total: 6 });
    });
  });
});
