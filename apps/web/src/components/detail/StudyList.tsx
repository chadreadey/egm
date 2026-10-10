import { useState } from "react";
import type { SourceTier, Study } from "@egm/shared";

const GROUPS: Array<{ tier: SourceTier; label: string }> = [
  { tier: "indexed", label: "Published" },
  { tier: "trials_registry", label: "Registered" },
  { tier: "grey", label: "Grey literature" },
];

function IdLink({ study }: { study: Study }) {
  const cls = "underline decoration-line hover:text-ink";
  if (study.pmid) return <a className={cls} href={`https://pubmed.ncbi.nlm.nih.gov/${study.pmid}/`} target="_blank" rel="noreferrer">{`PMID ${study.pmid}`}</a>;
  if (study.nct_id) return <a className={cls} href={`https://clinicaltrials.gov/study/${study.nct_id}`} target="_blank" rel="noreferrer">{study.nct_id}</a>;
  if (study.url) return <a className={cls} href={study.url} target="_blank" rel="noreferrer">Source</a>;
  return <span>{study.id}</span>;
}

function StudyRow({ study }: { study: Study }) {
  const [open, setOpen] = useState(false);
  const { screen, classification } = study;
  const meta = [study.year, classification?.population, classification?.geography].filter((v) => v !== undefined);
  return (
    <li className="border-b border-line py-1.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="text-left w-full font-sans text-[13px] text-ink">
        {study.title}
      </button>
      <div className="font-mono text-[11px] text-muted">
        <IdLink study={study} />
        {meta.map((m, i) => (
          <span key={i}>{` · ${m}`}</span>
        ))}
      </div>
      {open && (
        <div className="font-sans text-[12px] text-ink-2 mt-1 space-y-0.5">
          {screen && <p>{`Screened in: ${screen.reason}${screen.rule ? ` (rule ${screen.rule})` : ""}`}</p>}
          {classification?.confidence !== undefined && <p>{`Classification confidence: ${classification.confidence.toFixed(2)}`}</p>}
        </div>
      )}
    </li>
  );
}

export function StudyList({ studies }: { studies: Study[] }) {
  return (
    <section aria-labelledby="detail-studies" className="mb-4">
      <h3 id="detail-studies" className="font-sans text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">Studies in this cell</h3>
      {GROUPS.map(({ tier, label }) => {
        const group = studies.filter((s) => s.source_tier === tier);
        if (group.length === 0) return null;
        return (
          <div key={tier} className="mb-2">
            <div className="font-sans text-[11px] font-semibold text-ink-2">{`${label} · ${group.length}`}</div>
            <ul>
              {group.map((s) => (
                <StudyRow key={s.id} study={s} />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
