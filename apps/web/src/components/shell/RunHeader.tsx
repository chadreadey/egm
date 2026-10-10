import type { MapRun, Taxonomy } from "@egm/shared";

export interface RunHeaderProps {
  run: MapRun | null;
  /** A run is live (submitting/running/done...) — false means the illustrative demo is shown. */
  live: boolean;
  /** The run failed — titles the header "Run failed" when there is no MapRun to name. */
  failed?: boolean;
  studyCount: number;
  taxonomy: Taxonomy;
}

/** Run title + mono meta line; carries the illustrative-data caveat in demo mode. */
export function RunHeader({ run, live, failed = false, studyCount, taxonomy }: RunHeaderProps) {
  const title = run ? run.input.subjects.join(", ") : live ? (failed ? "Run failed" : "Run in progress") : "Ustekinumab biosimilars";
  const meta = run
    ? `${studyCount} studies · taxonomy ${run.taxonomy_version} · model ${run.model_id} · ${new Date(run.created_at).toLocaleDateString()}`
    : live
      ? "No results yet"
      : `${studyCount} studies · taxonomy ${taxonomy.version}`;

  return (
    <header className="px-7 pt-5 pb-3">
      <h2 className="font-serif text-2xl text-ink">{title}</h2>
      <p className="mt-1 font-mono text-[11px] text-muted">{meta}</p>
      {!live && (
        <p role="note" className="mt-2 inline-block rounded border border-gap bg-gap-bg px-3 py-1.5 font-mono text-xs text-gap">
          Illustrative data — fabricated for this demo, not a validated evidence assessment.
        </p>
      )}
    </header>
  );
}
