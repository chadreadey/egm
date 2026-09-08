/**
 * Turns the raw SSE event stream into a single overall completion percentage plus a
 * plain-words description of the current stage, for `<RunProgress>` (see
 * apps/web/src/components/RunProgress.tsx) and `useRun`'s `percent`/`stageLabel`/`stageDone`/
 * `stageTotal`.
 *
 * Pure function, independently testable, mirroring lib/deriveTrackerSteps.ts's shape: given
 * every event seen so far (in arrival order), where is the run right now?
 *
 * Stage weights reflect real cost, not step count (feedback: "a stale 'running' state is
 * useless... there needs to be a bar to show how far along the run is") — screen/classify are
 * the batched LLM stages that dominate a run's wall-clock time; matrix is a pure in-process
 * function; retrieve/synthesize/research_agenda sit in between.
 */
import type { PipelineEvent, PipelineStepName } from "../api/client";

/** Per-stage steps only — "pipeline" is the whole-run terminal event and has no bar segment. */
type StageStep = Exclude<PipelineStepName, "pipeline">;
/** Pipeline stage order, per packages/pipeline/src/orchestrator/runPipeline.ts. */
const STEP_ORDER: StageStep[] = ["retrieve", "screen", "classify", "matrix", "synthesize", "research_agenda"];

/** Sums to 100. */
const STEP_WEIGHTS: Record<StageStep, number> = {
  retrieve: 5,
  screen: 40,
  classify: 40,
  matrix: 2,
  synthesize: 10,
  research_agenda: 3,
};

const STEP_VERB: Record<StageStep, string> = {
  retrieve: "Retrieving",
  screen: "Screening",
  classify: "Classifying",
  matrix: "Building the evidence matrix",
  synthesize: "Synthesizing gap narratives",
  research_agenda: "Mining the research agenda",
};

const STEP_NOUN: Record<StageStep, string> = {
  retrieve: "queries",
  screen: "abstracts",
  classify: "studies",
  matrix: "cells",
  synthesize: "narratives",
  research_agenda: "studies",
};

/** Steps whose stage completes in a single tick (no batching — see runPipeline.ts) don't get a
 * "0 of 1" / "1 of 1" count appended; the verb alone says enough. */
const SINGLE_TICK_STEPS = new Set<StageStep>(["matrix", "synthesize", "research_agenda"]);

export type StageState = "queued" | "active" | "done" | "failed";

function stageStateFor(events: readonly PipelineEvent[], step: StageStep): StageState {
  let seenStarted = false;
  for (const e of events) {
    if (e.step !== step) continue;
    if (e.status === "done") return "done";
    if (e.status === "failed") return "failed";
    if (e.status === "started") seenStarted = true;
  }
  return seenStarted ? "active" : "queued";
}

/** The most recent `{done, total}` reported for `step` via a "progress" event, if any. */
function latestProgress(events: readonly PipelineEvent[], step: StageStep): { done: number; total: number } | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e === undefined || e.step !== step || e.status !== "progress") continue;
    const done = e.counts?.done;
    const total = e.counts?.total;
    if (typeof done === "number" && typeof total === "number") return { done, total };
  }
  return undefined;
}

function stepFraction(events: readonly PipelineEvent[], step: StageStep): number {
  const state = stageStateFor(events, step);
  if (state === "done") return 1;
  if (state === "failed" || state === "queued") return 0;
  const progress = latestProgress(events, step);
  if (progress && progress.total > 0) return Math.min(1, progress.done / progress.total);
  return 0;
}

export interface DerivedProgress {
  /** 0-100, rounded. Weighted sum of every step's own completion fraction. */
  percent: number;
  /** The current (first not-yet-done) step's name in plain words, e.g. "Screening 24 of 78
   * abstracts" — never a bare spinner. Falls back to the last step once every step is done. */
  stageLabel: string;
  /** The current step's own progress, when a "progress" event has reported one. */
  stageDone?: number;
  stageTotal?: number;
  /** Which pipeline step `stageLabel`/`stageDone`/`stageTotal` describe. */
  currentStep: StageStep;
}

export function deriveProgress(events: readonly PipelineEvent[]): DerivedProgress {
  let weightedPercent = 0;
  for (const step of STEP_ORDER) weightedPercent += STEP_WEIGHTS[step] * stepFraction(events, step);
  const percent = Math.max(0, Math.min(100, Math.round(weightedPercent)));

  const currentStep = STEP_ORDER.find((s) => stageStateFor(events, s) !== "done") ?? STEP_ORDER[STEP_ORDER.length - 1]!;
  const progress = latestProgress(events, currentStep);

  const stageLabel =
    progress && !SINGLE_TICK_STEPS.has(currentStep)
      ? `${STEP_VERB[currentStep]} ${progress.done} of ${progress.total} ${STEP_NOUN[currentStep]}`
      : STEP_VERB[currentStep];

  const result: DerivedProgress = { percent, stageLabel, currentStep };
  if (progress) {
    result.stageDone = progress.done;
    result.stageTotal = progress.total;
  }
  return result;
}
