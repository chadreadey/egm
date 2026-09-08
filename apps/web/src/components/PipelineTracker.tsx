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
}

/**
 * Retrieve -> Screen -> Classify -> Synthesize, live-pulse on the active step.
 * A product feature, not chrome (frontend.md): it makes multistep reasoning
 * legible in demos. No bare spinners — state is always named.
 */
export function PipelineTracker({ steps }: PipelineTrackerProps) {
  return (
    <ol className="flex flex-wrap gap-6 font-sans text-xs text-ink" aria-label="Agent pipeline progress">
      {steps.map((step, i) => (
        <li
          key={step.name}
          className={`flex items-center gap-2 ${step.state === "active" ? "egm-step--active" : ""}`}
        >
          <span className="font-mono text-ink/40">{i + 1}</span>
          <span
            className={`egm-step__dot inline-block w-2 h-2 rounded-full ${
              step.state === "done"
                ? "bg-teal"
                : step.state === "active"
                  ? "bg-amber"
                  : step.state === "failed"
                    ? "bg-red-600"
                    : "bg-line"
            }`}
            aria-hidden="true"
          />
          <span className="font-medium">{step.name}</span>
          <span className="text-ink/60" aria-label={`state: ${step.state}`}>
            {step.state === "queued" && "queued"}
            {step.state === "active" && "in progress"}
            {step.state === "done" && "done"}
            {step.state === "failed" && "failed"}
          </span>
          {step.count !== undefined && <span className="font-mono text-ink/60">({step.count})</span>}
        </li>
      ))}
    </ol>
  );
}
