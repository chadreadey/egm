/** Markdown report for a search gold run. Every number carries its plain-English meaning. */
import type { MissReason, Ratio, SearchAggregate, SearchCaseScore, SearchScoreReport } from "./types";

export function fmt(r: Ratio): string {
  if (r.value === null) return `n/a (0 of 0)`;
  return `${Math.round(r.value * 100)}% (${r.numerator} of ${r.denominator})`;
}

const REASON_TEXT: Record<MissReason, string> = {
  no_database_id: "no PubMed or registry ID, so neither database can return it",
  drug_name_miss: "the drug-name part of the query does not match the record",
  outcome_filter_miss: "the drug name matches, but none of the outcome filters do",
  beyond_cap: "it matches a query but ranks below the per-query retrieval cap (the run file records the cap used)",
  not_checked: "it matches a query whose capped result was not checked",
  not_retrieved: "it has an ID but matches no query (no diagnosis recorded)",
};

const REASON_ORDER: MissReason[] = ["beyond_cap", "no_database_id", "outcome_filter_miss", "drug_name_miss", "not_checked", "not_retrieved"];

const REASON_LABEL: Record<MissReason, string> = {
  no_database_id: "No PubMed or registry ID",
  drug_name_miss: "Drug name not matched",
  outcome_filter_miss: "Dropped by the outcome filters",
  beyond_cap: "Below the retrieval cap",
  not_checked: "Not checked",
  not_retrieved: "Not retrieved, no diagnosis",
};

function reasonLines(reasons: Partial<Record<MissReason, number>>): string[] {
  return REASON_ORDER.filter((r) => reasons[r])
    .sort((a, b) => (reasons[b] ?? 0) - (reasons[a] ?? 0))
    .map((r) => `- ${REASON_LABEL[r]}: ${reasons[r]}. Meaning: ${REASON_TEXT[r]}.`);
}

function aggregateBlock(title: string, a: SearchAggregate): string[] {
  const macro = a.macro_recall === null ? "n/a" : `${Math.round(a.macro_recall * 100)}%`;
  return [
    `### ${title} (${a.cases} case${a.cases === 1 ? "" : "s"})`,
    "",
    "| Measure | Result | What it means |",
    "|---|---|---|",
    `| Recall, pooled | ${fmt(a.micro_recall)} | Of every study the reviews included, the share our search put in front of a screener. Found ÷ all included studies. |`,
    `| Recall, average per case | ${macro} | The same share worked out per review and then averaged, so one big review does not dominate. |`,
    `| Indexed recall | ${fmt(a.micro_indexed_recall)} | Leaves out studies with no PubMed or registry ID, which no database search can return. Found ÷ studies with an ID. |`,
    `| Reachable recall | ${fmt(a.micro_reachable_recall)} | Only studies that match our query at all. The gap from 100% is what the per-query retrieval cap throws away. Found ÷ studies the full query matches. |`,
    `| Grey literature recall | ${fmt(a.micro_grey_recall)} | Conference abstracts and HTA reports only. |`,
    `| Brand or code name only | ${fmt(a.micro_synonym_only_recall)} | Studies whose PubMed title and abstract never use the generic name. |`,
    `| Lost to the cap | ${a.lost_to_cap} | Studies the query matches that rank below the retrieval cap by relevance. |`,
    `| Found only through ClinicalTrials.gov | ${a.found_via_ctgov_only} | Studies the registry search caught that the PubMed queries missed. |`,
    "",
    "Why studies were missed:",
    ...reasonLines(a.misses_by_reason),
    "",
  ];
}

function caseBlock(c: SearchCaseScore): string[] {
  const misses = c.items.filter((it) => !it.found);
  const lines = [
    `### ${c.case_id}${c.headline ? "" : " (not in headline numbers)"}`,
    "",
    `Recall ${fmt(c.recall)}. Indexed ${fmt(c.indexed_recall)}. Reachable ${fmt(c.reachable_recall)}. Grey ${fmt(c.grey_recall)}. Brand or code name only ${fmt(c.synonym_only_recall)}.`,
    "",
    `Found through PubMed: ${c.found_via_pubmed}. Found only through ClinicalTrials.gov: ${c.found_via_ctgov_only}. Lost to the cap: ${c.lost_to_cap}.`,
    "",
  ];
  if (misses.length > 0) {
    lines.push("Missed:", "");
    for (const m of misses) lines.push(`- ${m.label} (${m.kind}): ${REASON_TEXT[m.miss_reason!]}`);
    lines.push("");
  }
  return lines;
}

export function renderSearchReport(report: SearchScoreReport, title: string): string {
  const out = [
    `# ${title}`,
    "",
    report.mode === "live"
      ? "Mode: **live**. Every number below comes from real PubMed and ClinicalTrials.gov responses."
      : "Mode: **simulated**. These numbers do not come from real database responses and must not be quoted as live results.",
    "",
    "A study counts as found when its PMID is in the capped result of any PubMed query, or its NCT ID is in the capped result of the ClinicalTrials.gov query.",
    "",
    "## Summary",
    "",
    ...aggregateBlock("Headline cases (systematic reviews)", report.headline),
    ...aggregateBlock("All cases", report.all),
    "## Per case",
    "",
  ];
  for (const c of report.cases) out.push(...caseBlock(c));
  return `${out.join("\n").trimEnd()}\n`;
}
