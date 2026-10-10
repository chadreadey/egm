export type StepState = "queued" | "active" | "done" | "failed";

export interface PipelineStep {
  /** Widened from the original 4-name union (frontend.md's Retrieve/Screen/Classify/
   * Synthesize demo) to any stage label — the live pipeline emits 6 stages (see
   * packages/pipeline/src/orchestrator/runPipeline.ts's `PipelineStepName`), including
   * "Matrix" and "Research agenda", that the fixed union couldn't express. */
  name: string;
  state: StepState;
  count?: number;
}

export interface PipelineTrackerProps {
  steps: PipelineStep[];
  /** Stack the steps in a column (the left rail) instead of a wrapping row. */
  vertical?: boolean;
}

/**
 * Retrieve -> Screen -> Classify -> Synthesize, live-pulse on the active step.
 * A product feature, not chrome (frontend.md): it makes multistep reasoning
 * legible in demos. No bare spinners — state is always named.
 */
export function PipelineTracker({ steps, vertical = false }: PipelineTrackerProps) {
  return (
    <ol className={`flex font-sans text-xs text-ink ${vertical ? "flex-col gap-2" : "flex-wrap gap-6"}`} aria-label="Agent pipeline progress">
      {steps.map((step) => (
        <li
          key={step.name}
          className={`flex items-center justify-between gap-2 ${step.state === "active" ? "egm-step--active" : ""}`}
        >
          <span className="flex items-center gap-2">
            <span
              className={`egm-step__dot inline-block w-2 h-2 rounded-full ${
                step.state === "done"
                  ? "bg-ev-3"
                  : step.state === "active"
                    ? "bg-gap"
                    : step.state === "failed"
                      ? "bg-error"
                      : "bg-line"
              }`}
              aria-hidden="true"
            />
            <span className="font-semibold">
              {step.name}
              {step.state === "done" && <span aria-hidden="true"> ✓</span>}
            </span>
          </span>
          <span className="flex items-center gap-2 font-mono text-[11px] text-muted">
            <span aria-label={`state: ${step.state}`}>
              {step.state === "queued" && "queued"}
              {step.state === "active" && "in progress"}
              {step.state === "done" && "done"}
              {step.state === "failed" && "failed"}
            </span>
            {step.count !== undefined && <span>({step.count})</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
