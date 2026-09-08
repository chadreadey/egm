/**
 * Turns the raw SSE event stream into `PipelineStep[]` for `<PipelineTracker>`.
 *
 * Pure function, independently testable: given every event seen so far (in arrival order),
 * what state is each pipeline stage in right now?
 */
import type { PipelineEvent, PipelineStepName } from "../api/client";
import type { PipelineStep, StepState } from "../components/PipelineTracker";

/** Per-stage steps only — "pipeline" is the whole-run terminal event and has no bar segment. */
type StageStep = Exclude<PipelineStepName, "pipeline">;
/** Pipeline stage order per packages/pipeline/src/orchestrator/runPipeline.ts. */
const STEP_ORDER: StageStep[] = ["retrieve", "screen", "classify", "matrix", "synthesize", "research_agenda"];

const STEP_LABEL: Record<StageStep, string> = {
  retrieve: "Retrieve",
  screen: "Screen",
  classify: "Classify",
  matrix: "Matrix",
  synthesize: "Synthesize",
  research_agenda: "Research agenda",
};

/** A single, representative count for the step's tracker badge — picks the first count
 * value on the step's most recent event, if any. */
function countFor(event: PipelineEvent | undefined): number | undefined {
  if (event?.counts === undefined) return undefined;
  const values = Object.values(event.counts);
  return values.length > 0 ? values[0] : undefined;
}

export function deriveTrackerSteps(events: readonly PipelineEvent[]): PipelineStep[] {
  return STEP_ORDER.map((step) => {
    const stepEvents = events.filter((e) => e.step === step);
    const last = stepEvents[stepEvents.length - 1];

    let state: StepState = "queued";
    if (last?.status === "done") state = "done";
    else if (last?.status === "failed") state = "failed";
    // A "progress" event (see @egm/pipeline's PipelineEvent) is always sandwiched between a
    // step's "started" and "done"/"failed" — treat it the same as "started" so a step mid-batch
    // still reads (and pulses) as active, not queued.
    else if (last?.status === "started" || last?.status === "progress") state = "active";

    const doneEvent = [...stepEvents].reverse().find((e) => e.status === "done");
    const count = countFor(doneEvent ?? last);

    const result: PipelineStep = { name: STEP_LABEL[step], state };
    if (count !== undefined) result.count = count;
    return result;
  });
}
