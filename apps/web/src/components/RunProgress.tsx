import { useEffect, useRef, useState } from "react";

export interface RunProgressProps {
  /** 0-100, from useRun's weighted `percent` (lib/deriveProgress.ts). */
  percent: number;
  /** The current stage in plain words, e.g. "Screening 24 of 78 abstracts" — never a bare
   * spinner. */
  stageLabel: string;
  stageDone?: number;
  stageTotal?: number;
  /** Milliseconds since the run started. */
  elapsedMs: number;
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min === 0) return `${sec}s`;
  return `${min}m ${sec.toString().padStart(2, "0")}s`;
}

function formatEta(ms: number): string {
  if (ms < 30_000) return "less than a minute left";
  const min = Math.round(ms / 60_000);
  return `about ${min} min left`;
}

const MAX_SAMPLES = 8;

/**
 * Determinate progress bar (feedback: "a stale 'running' state is useless to any user. There
 * needs to be a bar to show how far along the run is"). Always shows real numbers — percent,
 * a plain-words stage description, and elapsed time — never a bare spinner; once at least two
 * progress ticks have been observed, a rough ETA is derived from the recent completion rate and
 * clearly labelled as an estimate.
 */
export function RunProgress({ percent, stageLabel, stageDone, stageTotal, elapsedMs }: RunProgressProps) {
  const samplesRef = useRef<Array<{ t: number; percent: number }>>([]);
  const [etaMs, setEtaMs] = useState<number | null>(null);

  // Re-sample on every distinct progress tick — keyed on stageDone/stageTotal (which change on
  // every batch, even when the rounded `percent` doesn't) as well as `percent` itself (which
  // still moves on stage transitions that carry no done/total, e.g. matrix -> synthesize).
  useEffect(() => {
    const samples = samplesRef.current;
    samples.push({ t: Date.now(), percent });
    if (samples.length > MAX_SAMPLES) samples.shift();

    if (samples.length < 2) return;
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    const dt = last.t - first.t;
    const dPercent = last.percent - first.percent;

    if (last.percent >= 100) {
      setEtaMs(null);
      return;
    }
    if (dt > 0 && dPercent > 0) {
      const ratePerMs = dPercent / dt;
      const remainingPercent = 100 - last.percent;
      setEtaMs(remainingPercent / ratePerMs);
    }
    // dPercent <= 0 (no progress since the last sample): keep the previous estimate rather than
    // flicker it away over a momentary lull.
  }, [percent, stageDone, stageTotal]);

  const hasEnoughSamples = samplesRef.current.length >= 2;
  const eta = hasEnoughSamples && etaMs !== null && percent < 100 ? etaMs : null;

  return (
    <div aria-label="Run progress" className="font-sans text-xs text-ink space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span>{stageLabel}</span>
        <span className="font-mono tabular-nums">{percent}%</span>
      </div>

      <div
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={stageLabel}
        className="h-2 w-full rounded-full bg-line overflow-hidden"
      >
        <div
          className="h-full bg-teal transition-[width] duration-300 ease-out motion-reduce:transition-none"
          style={{ width: `${percent}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-ink/60">
        <span>Elapsed {formatElapsed(elapsedMs)}</span>
        {stageDone !== undefined && stageTotal !== undefined && (
          <span>
            {stageDone} of {stageTotal}
          </span>
        )}
        {eta !== null && <span>{formatEta(eta)} (estimate)</span>}
      </div>
    </div>
  );
}
