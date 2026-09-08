import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Study, Taxonomy } from "@egm/shared";
import { createModelClient } from "../llm/client.js";
import { ProviderApiError } from "../llm/providerError.js";
import { createFakeAnthropicClient } from "../llm/testUtils.js";
import { classifyStudies } from "./classify.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, "../../fixtures/stages");
const taxonomyV1: Taxonomy = JSON.parse(
  readFileSync(path.resolve(here, "../../../../taxonomy/taxonomy_v1.json"), "utf8"),
);
const truncatedText = readFileSync(path.join(fixturesDir, "classify-truncated.txt"), "utf8");

function includedStudy(id: string, overrides: Partial<Study> = {}): Study {
  return {
    id,
    title: `Study ${id}`,
    abstract: `Abstract for ${id}.`,
    source: "pubmed",
    source_tier: "indexed",
    needs_review: false,
    screen: { include: true, reason: "in scope" },
    ...overrides,
  };
}

describe("classifyStudies", () => {
  const biologicSubject = { modality: "biologic", has_substitutable_alternative: true };

  it("classifies a valid batch, sets confidence, does not flag needs_review at/above threshold", async () => {
    const studies = [includedStudy("c1"), includedStudy("c2")];
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          classifications: [
            { id: "c1", d: "RCT", o: ["EFF"], conf: 0.9, pop: "adult", geo: "US", ind: "UC" },
            { id: "c2", d: "COH", o: ["SAF"], conf: 0.6, pop: "adult", geo: "US", ind: "UC" },
          ],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await classifyStudies({ studies, taxonomy: taxonomyV1, subject: biologicSubject, client });

    const c1 = result.studies.find((s) => s.id === "c1")!;
    const c2 = result.studies.find((s) => s.id === "c2")!;
    expect(c1.classification?.design).toBe("RCT");
    expect(c1.needs_review).toBe(false);
    expect(c2.needs_review).toBe(false); // 0.6 meets the default 0.6 threshold (not below it)
    expect(result.quarantined).toHaveLength(0);
  });

  it("routes conf: 0.3 to needs_review while retaining the classification", async () => {
    const studies = [includedStudy("low")];
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          classifications: [{ id: "low", d: "RCT", o: ["EFF"], conf: 0.3, pop: "adult", geo: "US", ind: "UC" }],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await classifyStudies({ studies, taxonomy: taxonomyV1, subject: biologicSubject, client });

    const low = result.studies[0]!;
    expect(low.needs_review).toBe(true);
    expect(low.classification?.design).toBe("RCT"); // retained, not dropped
  });

  it("flags a classification into a row inapplicable to the subject, and it never leaks into an applicable-only view", async () => {
    // Small-molecule subject: IMM does not apply (v1 restricts it to biologic/biosimilar).
    const smallMoleculeSubject = { modality: "small_molecule" };
    const studies = [includedStudy("sm1")];
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          classifications: [{ id: "sm1", d: "RCT", o: ["IMM"], conf: 0.95, pop: "adult", geo: "US", ind: "UC" }],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await classifyStudies({ studies, taxonomy: taxonomyV1, subject: smallMoleculeSubject, client });

    const sm1 = result.studies[0]!;
    expect(sm1.needs_review).toBe(true); // flagged despite high confidence
    expect(sm1.classification?.outcomes).toEqual(["IMM"]); // classification retained for review
  });

  it("salvages a truncated response into a partial classification; remaining records go to needs_review", async () => {
    const studies = ["c1", "c2", "c3", "c4", "c5"].map((id) => includedStudy(id));
    const fake = createFakeAnthropicClient([{ text: truncatedText, stop_reason: "max_tokens" }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await classifyStudies({
      studies,
      taxonomy: taxonomyV1,
      subject: biologicSubject,
      client,
      batchSize: 5,
    });

    const byId = new Map(result.studies.map((s) => [s.id, s]));
    for (const id of ["c1", "c2", "c3", "c4"]) {
      expect(byId.get(id)!.classification).toBeDefined();
    }
    const c5 = byId.get("c5")!;
    expect(c5.classification).toBeUndefined();
    expect(c5.needs_review).toBe(true);
    expect(result.quarantined).toHaveLength(0); // salvage succeeded; not a quarantine
  });

  it("quarantines a batch invalid twice; leaves already-classified studies alone", async () => {
    const studies = [includedStudy("bad1"), includedStudy("bad2")];
    const invalid = JSON.stringify({
      classifications: [{ id: "bad1", d: "NOT_A_CODE", o: ["EFF"], pop: "adult", geo: "US", ind: "UC" }],
    });
    const fake = createFakeAnthropicClient([{ text: invalid }, { text: invalid }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await classifyStudies({ studies, taxonomy: taxonomyV1, subject: biologicSubject, client });

    expect(result.quarantined).toHaveLength(1);
    expect(result.quarantined[0]!.stage).toBe("classify");
    for (const s of result.studies) {
      expect(s.needs_review).toBe(true);
      expect(s.classification).toBeUndefined();
    }
  });

  it("skips studies not included at screening, and studies already classified", async () => {
    const excluded = includedStudy("ex1", { screen: { include: false, reason: "wrong drug" } });
    const alreadyDone = includedStudy("done1", {
      classification: { design: "RCT", outcomes: ["EFF"], population: "adult", geography: "US", indication: "UC" },
    });
    const fake = createFakeAnthropicClient([]); // must never be called
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await classifyStudies({
      studies: [excluded, alreadyDone],
      taxonomy: taxonomyV1,
      subject: { modality: "biologic", has_substitutable_alternative: true },
      client,
    });

    expect(fake.calls).toHaveLength(0);
    expect(result.studies).toHaveLength(2);
  });

  it("splits a batch that comes back requestTooLarge (413) in half and retries both halves — no quarantine", async () => {
    const four = ["c1", "c2", "c3", "c4"].map((id) => includedStudy(id));
    const tooLarge = () => new ProviderApiError("too large", { class: "request_too_large" });
    const classification = (id: string) => ({ id, d: "RCT", o: ["EFF"], conf: 0.9, pop: "adult", geo: "US", ind: "UC" });
    const fake = createFakeAnthropicClient([
      { error: tooLarge() },
      { text: JSON.stringify({ classifications: [classification("c1"), classification("c2")] }) },
      { text: JSON.stringify({ classifications: [classification("c3"), classification("c4")] }) },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await classifyStudies({
      studies: four,
      taxonomy: taxonomyV1,
      subject: biologicSubject,
      client,
      batchSize: 4,
    });

    expect(fake.calls).toHaveLength(3);
    expect(result.quarantined).toHaveLength(0);
    expect(result.studies.every((s) => s.classification !== undefined)).toBe(true);
  });

  it("quarantines a single record that is still requestTooLarge on its own, with a clear message", async () => {
    const one = [includedStudy("solo")];
    const tooLarge = () => new ProviderApiError("too large", { class: "request_too_large" });
    const fake = createFakeAnthropicClient([{ error: tooLarge() }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await classifyStudies({
      studies: one,
      taxonomy: taxonomyV1,
      subject: biologicSubject,
      client,
      batchSize: 1,
    });

    expect(result.quarantined).toHaveLength(1);
    expect(result.quarantined[0]!.record_ids).toEqual(["solo"]);
    expect(result.quarantined[0]!.message).toMatch(/too large.*cannot be split further/i);
    expect(result.studies[0]!.needs_review).toBe(true);
  });

  describe("onProgress", () => {
    it("emits one progress event per batch, ending at total/total, over only the studies sent for classification", async () => {
      const eight = Array.from({ length: 8 }, (_, i) => includedStudy(`p${i}`));
      const classification = (id: string) => ({ id, d: "RCT", o: ["EFF"], conf: 0.9, pop: "adult", geo: "US", ind: "UC" });
      const responses = [0, 1].map((i) =>
        ({ text: JSON.stringify({ classifications: eight.slice(i * 4, i * 4 + 4).map((s) => classification(s.id)) }) }),
      );
      const fake = createFakeAnthropicClient(responses);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const progress: Array<{ done: number; total: number }> = [];
      const result = await classifyStudies({
        studies: eight,
        taxonomy: taxonomyV1,
        subject: biologicSubject,
        client,
        batchSize: 4,
        concurrency: 1,
        onProgress: (p) => progress.push(p),
      });

      expect(result.quarantined).toHaveLength(0);
      expect(progress).toHaveLength(2);
      expect(progress.every((p) => p.total === 8)).toBe(true);
      expect(progress.map((p) => p.done)).toEqual([4, 8]);
    });

    it("still reaches total when a batch is split by a requestTooLarge (413) retry", async () => {
      const four = ["c1", "c2", "c3", "c4"].map((id) => includedStudy(id));
      const tooLarge = () => new ProviderApiError("too large", { class: "request_too_large" });
      const classification = (id: string) => ({ id, d: "RCT", o: ["EFF"], conf: 0.9, pop: "adult", geo: "US", ind: "UC" });
      const fake = createFakeAnthropicClient([
        { error: tooLarge() },
        { text: JSON.stringify({ classifications: [classification("c1"), classification("c2")] }) },
        { text: JSON.stringify({ classifications: [classification("c3"), classification("c4")] }) },
      ]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const progress: Array<{ done: number; total: number }> = [];
      const result = await classifyStudies({
        studies: four,
        taxonomy: taxonomyV1,
        subject: biologicSubject,
        client,
        batchSize: 4,
        onProgress: (p) => progress.push(p),
      });

      expect(result.quarantined).toHaveLength(0);
      expect(progress).toHaveLength(2);
      expect(progress.every((p) => p.total === 4)).toBe(true);
      expect(progress[progress.length - 1]).toEqual({ done: 4, total: 4 });
    });

    it("still advances done for a quarantined batch", async () => {
      const studies = [includedStudy("bad1"), includedStudy("bad2")];
      const invalid = JSON.stringify({
        classifications: [{ id: "bad1", d: "NOT_A_CODE", o: ["EFF"], pop: "adult", geo: "US", ind: "UC" }],
      });
      const fake = createFakeAnthropicClient([{ text: invalid }, { text: invalid }]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      const progress: Array<{ done: number; total: number }> = [];
      const result = await classifyStudies({
        studies,
        taxonomy: taxonomyV1,
        subject: biologicSubject,
        client,
        onProgress: (p) => progress.push(p),
      });

      expect(result.quarantined).toHaveLength(1);
      expect(progress).toHaveLength(1);
      expect(progress[0]).toEqual({ done: 2, total: 2 });
    });
  });
});
