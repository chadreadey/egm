/**
 * Builds a goldcase-template.xlsx-shaped workbook in memory with exceljs, matching the exact
 * layout read from docs/02-evaluation/goldcase-template.xlsx during research for this unit:
 *
 *   "Case info": row1 header (Field,Value), rows 2+ one field per row.
 *   "True gaps": row1 free-text note, row2 header (outcome,design,outcome plain,design plain,status,notes), rows 3+ data.
 *   "Studies":   row1 free-text note, row2 header (ref,pmid,doi,nct_id,year,design,outcomes,population,geography,indication,must_find,synonym_only,source_tier,notes), rows 3+ data.
 *
 * Never committed as a binary — built fresh by every test run.
 */

import ExcelJS from "exceljs";

export interface CaseInfoRow {
  case_id?: string;
  drug?: string;
  indication_scope?: string;
  taxonomy_version?: string;
  labeled_by?: string;
  labeled_at?: string;
  notes?: string;
}

export interface StudyRow {
  ref?: string;
  pmid?: string;
  doi?: string;
  nct_id?: string;
  year?: number;
  design?: string;
  outcomes?: string;
  population?: string;
  geography?: string;
  indication?: string;
  must_find?: string;
  synonym_only?: string;
  source_tier?: string;
  notes?: string;
}

export interface GapRow {
  outcome?: string;
  design?: string;
  status?: string;
  notes?: string;
}

const DEFAULT_CASE_INFO: Required<CaseInfoRow> = {
  case_id: "test-case",
  drug: "testolimumab",
  indication_scope: "all",
  taxonomy_version: "vEVAL-TEST",
  labeled_by: "tester",
  labeled_at: "2026-01-01",
  notes: "",
};

const DEFAULT_STUDY: Required<StudyRow> = {
  ref: "Smith 2023",
  pmid: "12345",
  doi: "",
  nct_id: "",
  year: 2023,
  design: "TRIAL",
  outcomes: "EFF",
  population: "adult",
  geography: "US",
  indication: "IBD",
  must_find: "yes",
  synonym_only: "no",
  source_tier: "indexed",
  notes: "",
};

export function buildWorkbook(opts: {
  caseInfo?: CaseInfoRow;
  studies?: StudyRow[];
  gaps?: GapRow[];
}): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const caseInfo = { ...DEFAULT_CASE_INFO, ...opts.caseInfo };

  const info = wb.addWorksheet("Case info");
  info.addRow(["Field", "Value"]);
  info.addRow(["case_id", caseInfo.case_id]);
  info.addRow(["drug", caseInfo.drug]);
  info.addRow(["indication_scope", caseInfo.indication_scope]);
  info.addRow(["taxonomy_version", caseInfo.taxonomy_version]);
  info.addRow(["labeled_by", caseInfo.labeled_by]);
  info.addRow(["labeled_at", caseInfo.labeled_at]);
  info.addRow(["notes", caseInfo.notes]);

  const gapsSheet = wb.addWorksheet("True gaps");
  gapsSheet.addRow(["JOB 1 note row"]);
  gapsSheet.addRow(["outcome", "design", "outcome (plain English)", "design (plain English)", "status", "notes"]);
  for (const g of opts.gaps ?? []) {
    gapsSheet.addRow([g.outcome ?? "", g.design ?? "", "", "", g.status ?? "", g.notes ?? ""]);
  }

  const studiesSheet = wb.addWorksheet("Studies");
  studiesSheet.addRow(["JOB 2 note row"]);
  studiesSheet.addRow([
    "ref (citation)", "pmid", "doi", "nct_id", "year", "design", "outcomes",
    "population", "geography", "indication", "must_find", "synonym_only", "source_tier", "notes",
  ]);
  for (const raw of opts.studies ?? [studyRow({})]) {
    studiesSheet.addRow([
      raw.ref, raw.pmid, raw.doi, raw.nct_id, raw.year, raw.design, raw.outcomes,
      raw.population, raw.geography, raw.indication, raw.must_find, raw.synonym_only, raw.source_tier, raw.notes,
    ]);
  }

  return wb;
}

/** A fully-valid study row, with overrides — use to isolate exactly one broken field per test. */
export function studyRow(overrides: StudyRow): StudyRow {
  return { ...DEFAULT_STUDY, ...overrides };
}

/** `n` distinct valid study rows (distinct identifiers), useful for satisfying/breaking rule 6. */
export function validStudyRows(n: number, overrides: StudyRow = {}): StudyRow[] {
  return Array.from({ length: n }, (_, i) => studyRow({ ...overrides, pmid: `${1000 + i}`, ref: `Study ${i}` }));
}

/** The 8 primary cells for the eval fixture taxonomy (EFF/SAF/PRO/QOL x TRIAL/OBS), all "unknown". */
export function allUnknownGaps(): GapRow[] {
  const outcomes = ["EFF", "SAF", "PRO", "QOL"];
  const designs = ["TRIAL", "OBS"];
  const rows: GapRow[] = [];
  for (const outcome of outcomes) for (const design of designs) rows.push({ outcome, design, status: "unknown" });
  return rows;
}
