/**
 * Gold-case ingestion (EGM-13). Parses `docs/02-evaluation/goldcase-template.xlsx` (or any
 * workbook built to the same layout) into a `GoldCase`, enforcing the seven rules in
 * docs/02-evaluation/gold-set-schema.md section 6.
 *
 * Never coerce a bad value: an unparseable cell is a rejection, not a best-effort guess.
 * Rules 1-5 and 7 reject (all offending rows collected and named before throwing); rule 6
 * warns. Sheet layout (fixed, matches the shipped template):
 *   - "Case info": row 1 header ("Field","Value"), rows 2+ one field per row in column A/B.
 *   - "True gaps": row 1 a free-text note, row 2 header, rows 3+ one scoreable cell per row
 *     (outcome, design, outcome plain, design plain, status, notes).
 *   - "Studies":   row 1 a free-text note, row 2 header, rows 3+ one study per row.
 */

import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import {
  isValidDesign,
  isValidOutcome,
  loadTaxonomy,
  type GoldCase,
  type GoldGap,
  type GoldStudy,
  type Taxonomy,
} from "@egm/shared";

export class GoldCaseValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid gold case workbook:\n  - ${issues.join("\n  - ")}`);
    this.name = "GoldCaseValidationError";
    this.issues = issues;
  }
}

let cachedDefaultTaxonomy: Taxonomy | undefined;
/** The pinned taxonomy (v1), read from the shipped file, used when no taxonomy is passed. */
export function defaultTaxonomy(): Taxonomy {
  if (cachedDefaultTaxonomy === undefined) {
    const url = new URL("../../../taxonomy/taxonomy_v1.json", import.meta.url);
    const json = JSON.parse(readFileSync(url, "utf8")) as unknown;
    cachedDefaultTaxonomy = loadTaxonomy(json);
  }
  return cachedDefaultTaxonomy;
}

function cellString(value: ExcelJS.CellValue): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "object") {
    // exceljs rich text / hyperlink / formula-result objects.
    const obj = value as { text?: string; result?: ExcelJS.CellValue; richText?: Array<{ text: string }> };
    if (typeof obj.text === "string") return obj.text.trim();
    if (Array.isArray(obj.richText)) return obj.richText.map((r) => r.text).join("").trim();
    if (obj.result !== undefined) return cellString(obj.result);
    return undefined;
  }
  const s = String(value).trim();
  return s === "" ? undefined : s;
}

function rowIsBlank(row: ExcelJS.Row, lastCol: number): boolean {
  for (let c = 1; c <= lastCol; c++) {
    if (cellString(row.getCell(c).value) !== undefined) return false;
  }
  return true;
}

/** Strict yes/no parse. Never guesses: anything else is a caller-reported error. */
function parseYesNo(raw: string | undefined): boolean | { error: string } {
  if (raw === undefined) return { error: "missing (expected yes/no)" };
  const v = raw.trim().toLowerCase();
  if (v === "yes" || v === "true") return true;
  if (v === "no" || v === "false") return false;
  return { error: `"${raw}" is not yes/no` };
}

const SOURCE_TIERS = new Set(["indexed", "trials_registry", "grey"]);
const POPULATIONS = new Set(["adult", "pediatric", "mixed", "unclear"]);
const GEOGRAPHIES = new Set(["US", "non-US", "multinational", "unclear"]);

function normalizeIdentifierKey(kind: "pmid" | "doi" | "nct_id", value: string): string {
  if (kind === "doi") return `doi:${value.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "")}`;
  if (kind === "nct_id") return `nct_id:${value.trim().toUpperCase()}`;
  return `pmid:${value.trim()}`;
}

function getSheet(wb: ExcelJS.Workbook, name: string): ExcelJS.Worksheet {
  const ws = wb.getWorksheet(name);
  if (ws === undefined) throw new GoldCaseValidationError([`workbook is missing the required "${name}" sheet`]);
  return ws;
}

export interface IngestResult {
  case: GoldCase;
  warnings: string[];
}

/**
 * Parses a gold-case workbook. exceljs's own `.xlsx` parser is promise-based (there is no
 * synchronous path for reading a real zip/XML workbook in Node), so this returns a Promise
 * despite the unit spec's shorthand signature `ingestWorkbook(path | Buffer): {...}` —
 * every call site in this package (CLI, tests) `await`s it.
 */
export async function ingestWorkbook(
  input: string | Buffer,
  taxonomy: Taxonomy = defaultTaxonomy(),
): Promise<IngestResult> {
  const wb = new ExcelJS.Workbook();
  if (typeof input === "string") {
    await wb.xlsx.readFile(input);
  } else {
    await wb.xlsx.load(input as unknown as ExcelJS.Buffer);
  }
  return buildGoldCase(wb, taxonomy);
}

function buildGoldCase(wb: ExcelJS.Workbook, taxonomy: Taxonomy): IngestResult {
  const issues: string[] = [];
  const warnings: string[] = [];

  // ---- Case info ------------------------------------------------------------------
  const caseInfoSheet = getSheet(wb, "Case info");
  const fields = new Map<string, string>();
  caseInfoSheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return; // header
    const field = cellString(row.getCell(1).value);
    const value = cellString(row.getCell(2).value);
    if (field === undefined) return;
    if (value !== undefined) fields.set(field, value);
  });

  const case_id = fields.get("case_id");
  const drug = fields.get("drug");
  const indication_scope_raw = fields.get("indication_scope");
  const taxonomy_version = fields.get("taxonomy_version");
  const labeled_by = fields.get("labeled_by");
  const labeled_at = fields.get("labeled_at");
  const notes = fields.get("notes");

  if (case_id === undefined) issues.push(`Case info: "case_id" is required`);
  if (drug === undefined) issues.push(`Case info: "drug" is required`);
  if (labeled_by === undefined) issues.push(`Case info: "labeled_by" is required`);
  if (labeled_at === undefined) issues.push(`Case info: "labeled_at" is required`);

  // Rule 4: taxonomy_version missing or mismatched -> reject.
  if (taxonomy_version === undefined) {
    issues.push(`Case info: "taxonomy_version" is required (pinned taxonomy is ${taxonomy.version})`);
  } else if (taxonomy_version !== taxonomy.version) {
    issues.push(
      `Case info: taxonomy_version "${taxonomy_version}" does not match the pinned taxonomy "${taxonomy.version}"`,
    );
  }

  const indication_scope: "all" | string[] =
    indication_scope_raw === undefined || indication_scope_raw.toLowerCase() === "all"
      ? "all"
      : indication_scope_raw.split(",").map((s) => s.trim()).filter((s) => s !== "");

  // ---- Studies ----------------------------------------------------------------------
  const studiesSheet = getSheet(wb, "Studies");
  const studies: GoldStudy[] = [];
  const seenIdentifiers = new Map<string, number>(); // normalized key -> first row number
  let synonymOnlyCount = 0;
  let greyCount = 0;

  const lastStudiesCol = 14; // ref pmid doi nct_id year design outcomes population geography indication must_find synonym_only source_tier notes
  studiesSheet.eachRow((row, rowNumber) => {
    if (rowNumber <= 2) return; // note row + header row
    if (rowIsBlank(row, lastStudiesCol)) return;

    const ref = cellString(row.getCell(1).value);
    const label = `Studies!row ${rowNumber}${ref !== undefined ? ` (ref="${ref}")` : ""}`;
    const pmid = cellString(row.getCell(2).value);
    const doi = cellString(row.getCell(3).value);
    const nct_id = cellString(row.getCell(4).value);
    const yearRaw = row.getCell(5).value;
    const designRaw = cellString(row.getCell(6).value);
    const outcomesRaw = cellString(row.getCell(7).value);
    const populationRaw = cellString(row.getCell(8).value);
    const geographyRaw = cellString(row.getCell(9).value);
    const indication = cellString(row.getCell(10).value);
    const mustFindRaw = cellString(row.getCell(11).value);
    const synonymOnlyRaw = cellString(row.getCell(12).value);
    const sourceTierRaw = cellString(row.getCell(13).value);
    const rowNotes = cellString(row.getCell(14).value);

    if (ref === undefined) {
      issues.push(`${label}: "ref" is required`);
    }

    // Rule 3: at least one identifier.
    if (pmid === undefined && doi === undefined && nct_id === undefined) {
      issues.push(`${label}: at least one of pmid/doi/nct_id is required`);
    }

    // Rule 7: duplicate identifier within the case.
    for (const [kind, value] of [
      ["pmid", pmid],
      ["doi", doi],
      ["nct_id", nct_id],
    ] as const) {
      if (value === undefined) continue;
      const key = normalizeIdentifierKey(kind, value);
      const firstRow = seenIdentifiers.get(key);
      if (firstRow !== undefined) {
        issues.push(`${label}: duplicate ${kind} "${value}" — already used in Studies row ${firstRow}`);
      } else {
        seenIdentifiers.set(key, rowNumber);
      }
    }

    // Rule 1: design code must be in the pinned taxonomy.
    if (designRaw === undefined) {
      issues.push(`${label}: "design" is required`);
    } else if (!isValidDesign(taxonomy, designRaw)) {
      issues.push(`${label}: design code "${designRaw}" is not in taxonomy ${taxonomy.version}`);
    }

    // Rule 2: outcomes non-empty; rule 1: every outcome code must be valid.
    const outcomes = outcomesRaw === undefined ? [] : outcomesRaw.split(",").map((s) => s.trim()).filter((s) => s !== "");
    if (outcomes.length === 0) {
      issues.push(`${label}: "outcomes" must be non-empty`);
    } else {
      for (const code of outcomes) {
        if (!isValidOutcome(taxonomy, code)) {
          issues.push(`${label}: outcome code "${code}" is not in taxonomy ${taxonomy.version}`);
        }
      }
    }

    if (populationRaw === undefined || !POPULATIONS.has(populationRaw)) {
      issues.push(`${label}: "population" must be one of adult/pediatric/mixed/unclear, got ${JSON.stringify(populationRaw)}`);
    }
    if (geographyRaw === undefined || !GEOGRAPHIES.has(geographyRaw)) {
      issues.push(`${label}: "geography" must be one of US/non-US/multinational/unclear, got ${JSON.stringify(geographyRaw)}`);
    }
    if (indication === undefined) {
      issues.push(`${label}: "indication" is required`);
    }

    const mustFind = parseYesNo(mustFindRaw);
    if (typeof mustFind !== "boolean") issues.push(`${label}: "must_find" ${mustFind.error}`);

    const synonymOnly = parseYesNo(synonymOnlyRaw);
    if (typeof synonymOnly !== "boolean") issues.push(`${label}: "synonym_only" ${synonymOnly.error}`);
    else if (synonymOnly) synonymOnlyCount++;

    if (sourceTierRaw === undefined || !SOURCE_TIERS.has(sourceTierRaw)) {
      issues.push(`${label}: "source_tier" must be one of indexed/trials_registry/grey, got ${JSON.stringify(sourceTierRaw)}`);
    } else if (sourceTierRaw === "grey") {
      greyCount++;
    }

    // Only record a fully-formed row; a row with issues never gets silently coerced into
    // the output — validation already flagged it, so we still record what we can for
    // completeness of the row count, but callers see the thrown issues, never this array,
    // when `issues` is non-empty overall.
    if (
      ref !== undefined &&
      designRaw !== undefined &&
      outcomes.length > 0 &&
      populationRaw !== undefined &&
      POPULATIONS.has(populationRaw) &&
      geographyRaw !== undefined &&
      GEOGRAPHIES.has(geographyRaw) &&
      indication !== undefined &&
      typeof mustFind === "boolean" &&
      typeof synonymOnly === "boolean" &&
      sourceTierRaw !== undefined &&
      SOURCE_TIERS.has(sourceTierRaw)
    ) {
      const study: GoldStudy = {
        ref,
        design: designRaw,
        outcomes,
        population: populationRaw as GoldStudy["population"],
        geography: geographyRaw as GoldStudy["geography"],
        indication,
        must_find: mustFind,
        synonym_only: synonymOnly,
        source_tier: sourceTierRaw as GoldStudy["source_tier"],
      };
      if (pmid !== undefined) study.pmid = pmid;
      if (doi !== undefined) study.doi = doi;
      if (nct_id !== undefined) study.nct_id = nct_id;
      if (yearRaw !== null && yearRaw !== undefined && typeof yearRaw === "number") study.year = yearRaw;
      if (rowNotes !== undefined) study.notes = rowNotes;
      studies.push(study);
    }
  });

  // Rule 6: warn (never reject) below the stress-test floors.
  if (synonymOnlyCount < 3) {
    warnings.push(`Studies: only ${synonymOnlyCount} synonym_only row(s) (need >= 3) — synonym stress test did not fully fire`);
  }
  if (greyCount < 2) {
    warnings.push(`Studies: only ${greyCount} grey-tier row(s) (need >= 2) — grey-literature recall did not fully fire`);
  }

  // ---- True gaps ----------------------------------------------------------------------
  const gapsSheet = getSheet(wb, "True gaps");
  const true_gaps: GoldGap[] = [];
  const lastGapsCol = 6;
  gapsSheet.eachRow((row, rowNumber) => {
    if (rowNumber <= 2) return; // note row + header row
    if (rowIsBlank(row, lastGapsCol)) return;

    const outcome = cellString(row.getCell(1).value);
    const design = cellString(row.getCell(2).value);
    const statusRaw = cellString(row.getCell(5).value);
    const gapNotes = cellString(row.getCell(6).value);
    const label = `True gaps!row ${rowNumber} (${outcome ?? "?"}/${design ?? "?"})`;

    if (outcome === undefined) {
      issues.push(`${label}: "outcome" is required`);
    } else if (!isValidOutcome(taxonomy, outcome)) {
      issues.push(`${label}: outcome code "${outcome}" is not in taxonomy ${taxonomy.version}`);
    }
    if (design === undefined) {
      issues.push(`${label}: "design" is required`);
    } else if (!isValidDesign(taxonomy, design)) {
      issues.push(`${label}: design code "${design}" is not in taxonomy ${taxonomy.version}`);
    }

    // Blank status -> unknown (spec: "Unknown-status gap rows that are blank are treated as unknown").
    let status: GoldGap["status"];
    if (statusRaw === undefined || statusRaw.trim() === "") {
      status = "unknown";
    } else if (statusRaw === "confident_empty" || statusRaw === "unknown") {
      status = statusRaw;
    } else {
      issues.push(`${label}: status "${statusRaw}" must be confident_empty, unknown, or blank`);
      status = "unknown"; // placeholder only so we can keep scanning for more issues; case is rejected regardless.
    }

    // Rule 5: a confident_empty gap in a non-primary-evidence column -> reject.
    if (status === "confident_empty" && design !== undefined) {
      if (!taxonomy.gap_rules.primary_evidence_columns.includes(design)) {
        issues.push(
          `${label}: confident_empty claimed in "${design}", a non-primary-evidence column ` +
            `(primary-evidence columns are ${taxonomy.gap_rules.primary_evidence_columns.join(", ")})`,
        );
      }
    }

    if (outcome !== undefined && design !== undefined) {
      const gap: GoldGap = { outcome, design, status };
      if (gapNotes !== undefined) gap.notes = gapNotes;
      true_gaps.push(gap);
    }
  });

  if (issues.length > 0) {
    throw new GoldCaseValidationError(issues);
  }

  const goldCase: GoldCase = {
    case_id: case_id!,
    drug: drug!,
    indication_scope,
    taxonomy_version: taxonomy_version!,
    labeled_by: labeled_by!,
    labeled_at: labeled_at!,
    studies,
    true_gaps,
  };
  if (notes !== undefined) goldCase.notes = notes;

  return { case: goldCase, warnings };
}

/** Exposed for tests that already hold a loaded `ExcelJS.Workbook` (e.g. a fixture built in-memory). */
export { buildGoldCase as ingestFromWorkbook };
