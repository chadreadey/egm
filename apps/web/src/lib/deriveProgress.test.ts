import { describe, expect, it } from "vitest";
import type { PipelineEvent } from "../api/client";
import { deriveProgress } from "./deriveProgress";

describe("deriveProgress", () => {
  it("returns 0% and the first step's label before anything has started", () => {
    const result = deriveProgress([]);
    expect(result.percent).toBe(0);
    expect(result.currentStep).toBe("retrieve");
    expect(result.stageLabel).toBe("Retrieving");
    expect(result.stageDone).toBeUndefined();
    expect(result.stageTotal).toBeUndefined();
  });

  it("weights a fully-done retrieve (5%) plus a half-done screen (40% * 0.5 = 20%) to 25%", () => {
    const events: PipelineEvent[] = [
      { step: "retrieve", status: "started" },
      { step: "retrieve", status: "done", counts: { candidates: 10, queries: 4 } },
      { step: "screen", status: "started" },
      { step: "screen", status: "progress", counts: { done: 10, total: 20 } },
    ];
    const result = deriveProgress(events);
    expect(result.percent).toBe(25);
    expect(result.currentStep).toBe("screen");
    expect(result.stageLabel).toBe("Screening 10 of 20 abstracts");
    expect(result.stageDone).toBe(10);
    expect(result.stageTotal).toBe(20);
  });

  it("matches the example labels: 'Screening 24 of 78 abstracts' and 'Classifying 9 of 17 studies'", () => {
    const screening = deriveProgress([
      { step: "retrieve", status: "done" },
      { step: "screen", status: "started" },
      { step: "screen", status: "progress", counts: { done: 24, total: 78 } },
    ]);
    expect(screening.stageLabel).toBe("Screening 24 of 78 abstracts");

    const classifying = deriveProgress([
      { step: "retrieve", status: "done" },
      { step: "screen", status: "done" },
      { step: "classify", status: "started" },
      { step: "classify", status: "progress", counts: { done: 9, total: 17 } },
    ]);
    expect(classifying.stageLabel).toBe("Classifying 9 of 17 studies");
  });

  it("reaches 100% once every step has a 'done' event", () => {
    const events: PipelineEvent[] = [
      "retrieve", "screen", "classify", "matrix", "synthesize", "research_agenda",
    ].map((step) => ({ step: step as PipelineEvent["step"], status: "done" }));
    const result = deriveProgress(events);
    expect(result.percent).toBe(100);
    expect(result.currentStep).toBe("research_agenda");
  });

  it("single-tick steps (matrix/synthesize/research_agenda) label without a done/total count", () => {
    const result = deriveProgress([
      { step: "retrieve", status: "done" },
      { step: "screen", status: "done" },
      { step: "classify", status: "done" },
      { step: "matrix", status: "done" },
      { step: "synthesize", status: "started" },
      { step: "synthesize", status: "progress", counts: { done: 1, total: 1 } },
    ]);
    expect(result.currentStep).toBe("synthesize");
    expect(result.stageLabel).toBe("Synthesizing gap narratives");
  });

  it("a failed step contributes 0 to the weighted percent and is not treated as the current step moving past it", () => {
    const result = deriveProgress([
      { step: "retrieve", status: "started" },
      { step: "retrieve", status: "failed" },
    ]);
    expect(result.percent).toBe(0);
    // "failed" isn't "done", so it's still reported as the (stalled) current step — the run
    // will be reported failed elsewhere (RunStatus), not silently skipped over here.
    expect(result.currentStep).toBe("retrieve");
  });

  it("clamps at 100 and never goes negative", () => {
    const allDone: PipelineEvent[] = [
      "retrieve", "screen", "classify", "matrix", "synthesize", "research_agenda",
    ].map((step) => ({ step: step as PipelineEvent["step"], status: "done" }));
    expect(deriveProgress(allDone).percent).toBeLessThanOrEqual(100);
    expect(deriveProgress([]).percent).toBeGreaterThanOrEqual(0);
  });
});
