/**
 * Renders the miss report (EGM-15) — the artifact for error-review sessions
 * (docs/02-evaluation/eval-framework.md: "she looks at misses, not scores"). Written for a
 * pharmacist, not a log: plain language, no field names or internal jargon, one section per
 * failure class, each item explaining what happened and where it was lost.
 */

import type { EvalResult, GapCellRef, StudyMiss } from "./types";

function pct(rate: number | null): string {
  return rate === null ? "n/a" : `${(rate * 100).toFixed(1)}%`;
}

function countedLine(label: string, r: { numerator: number; denominator: number; rate: number | null }): string {
  return `- ${label}: ${r.numerator} / ${r.denominator} (${pct(r.rate)})`;
}

function stageLabel(stage: StudyMiss["stage"]): string {
  switch (stage) {
    case "not_retrieved":
      return "Not retrieved";
    case "excluded_at_screening":
      return "Excluded at screening";
    case "misclassified":
      return "Misclassified";
    case "ok":
      return "OK";
  }
}

function describeMiss(miss: StudyMiss): string {
  const idBits: string[] = [];
  if (miss.identifiers.pmid !== undefined) idBits.push(`PMID ${miss.identifiers.pmid}`);
  if (miss.identifiers.doi !== undefined) idBits.push(`DOI ${miss.identifiers.doi}`);
  if (miss.identifiers.nct_id !== undefined) idBits.push(miss.identifiers.nct_id);
  const idStr = idBits.length > 0 ? ` (${idBits.join(", ")})` : "";
  const flag = miss.must_find ? " **[must-find]**" : "";

  const lines: string[] = [`- **${miss.ref}**${idStr}${flag} — ${stageLabel(miss.stage)}`];

  if (miss.stage === "not_retrieved") {
    lines.push(`  The pipeline never found this study, so nothing downstream could recover it.`);
  } else if (miss.stage === "excluded_at_screening") {
    lines.push(`  Retrieved, then screened out. Stated reason: "${miss.reason ?? "none given"}".`);
  } else if (miss.stage === "misclassified") {
    const gold = miss.gold;
    const pred = miss.predicted;
    lines.push(
      `  Expected: design ${gold.design}, outcomes [${gold.outcomes.join(", ")}], population ${gold.population}, geography ${gold.geography}, indication "${gold.indication}".`,
    );
    if (pred !== undefined) {
      lines.push(
        `  Pipeline said: design ${pred.design}, outcomes [${pred.outcomes.join(", ")}], population ${pred.population}, geography ${pred.geography}, indication "${pred.indication}".`,
      );
    } else {
      lines.push(`  Included at screening but never reached classification.`);
      if (miss.reason !== undefined) lines.push(`  Note: ${miss.reason}`);
    }
  }
  return lines.join("\n");
}

function describeCell(cell: GapCellRef): string {
  const studies = cell.study_ids.length > 0 ? cell.study_ids.join(", ") : "(none)";
  return `- **${cell.outcome} / ${cell.design}** — study id(s): ${studies}`;
}

/** Markdown report of everything an error-review session needs, in plain language. */
export function renderMissReport(result: EvalResult): string {
  const lines: string[] = [];
  lines.push(`# Evidence Gap Mapper — evaluation report`);
  lines.push("");
  lines.push(`**Case:** ${result.case_id}  `);
  lines.push(`**Pipeline:** ${result.pipeline_version}  **Model:** ${result.model_id}  **Taxonomy:** ${result.taxonomy_version}  **Scored:** ${result.date}`);
  lines.push("");

  lines.push(`## Summary`);
  lines.push(countedLine("Retrieval recall (must-find studies)", result.retrieval.must_find));
  lines.push(countedLine("Retrieval recall (bonus studies, informational only)", result.retrieval.bonus));
  lines.push(countedLine("Screening over-exclusion rate", result.screening.over_exclusion_rate));
  lines.push(
    `- Design classification accuracy: ${result.classification.design.correct} / ${result.classification.design.total} (${pct(result.classification.design.accuracy)})`,
  );
  lines.push(
    `- Outcome (multi-label) F1: precision ${pct(result.classification.outcomes.precision)}, recall ${pct(result.classification.outcomes.recall)}, F1 ${pct(result.classification.outcomes.f1)}`,
  );
  lines.push(
    countedLine(
      `**Gap-claim precision (the ship gate — target >= 0.95, always read with its raw counts)**`,
      result.gap_claims.precision,
    ),
  );
  lines.push(countedLine("Partial-coverage claim precision", result.partial_coverage.claim_precision));
  lines.push(
    countedLine(
      "Dangerous direction — true-partial cells the pipeline reported as fully covered",
      result.partial_coverage.reported_as_evidence,
    ),
  );
  lines.push("");

  const notFound = result.misses.filter((m) => m.stage === "not_retrieved");
  const excluded = result.misses.filter((m) => m.stage === "excluded_at_screening");
  const misclassified = result.misses.filter((m) => m.stage === "misclassified");

  lines.push(`## Missed studies (${notFound.length + excluded.length + misclassified.length} of ${result.misses.length})`);
  lines.push("");
  lines.push(`Every study gold expected on the map, and where the pipeline lost it. Studies scored "OK" are omitted here.`);
  lines.push("");

  if (notFound.length > 0) {
    lines.push(`### Not retrieved (${notFound.length})`);
    for (const m of notFound) lines.push(describeMiss(m));
    lines.push("");
  }
  if (excluded.length > 0) {
    lines.push(`### Excluded at screening (${excluded.length})`);
    for (const m of excluded) lines.push(describeMiss(m));
    lines.push("");
  }
  if (misclassified.length > 0) {
    lines.push(`### Misclassified (${misclassified.length})`);
    for (const m of misclassified) lines.push(describeMiss(m));
    lines.push("");
  }
  if (notFound.length + excluded.length + misclassified.length === 0) {
    lines.push(`No misses — every gold study was retrieved, included, and classified correctly.`);
    lines.push("");
  }

  lines.push(`## False gaps (${result.gap_claims.false_gaps.length})`);
  lines.push(`The pipeline reported these cells as empty; gold has a study sitting in them. This is the reputational failure mode.`);
  lines.push("");
  if (result.gap_claims.false_gaps.length === 0) {
    lines.push(`None.`);
  } else {
    for (const c of result.gap_claims.false_gaps) lines.push(describeCell(c));
  }
  lines.push("");

  lines.push(`## Over-claims (${result.gap_claims.over_claims.length})`);
  lines.push(`Gold is confident these cells are empty; the pipeline filled them anyway. Check the listed studies for a misclassification.`);
  lines.push("");
  if (result.gap_claims.over_claims.length === 0) {
    lines.push(`None.`);
  } else {
    for (const c of result.gap_claims.over_claims) lines.push(describeCell(c));
  }
  lines.push("");

  return lines.join("\n");
}
