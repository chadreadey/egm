/**
 * The classification sheet (docs/01-architecture/prompt-contracts-v2.md, "The two sheets" and
 * "Classification"). The model returns design OBSERVATIONS; this module derives the design CODE
 * by walking an ordered ladder of rows, first match wins.
 *
 * Why: the taxonomy's own COH boundary says "the DATA SOURCE decides, not the design", but a
 * single design code asks the model to make that call while reading an abstract that calls
 * itself a "retrospective cohort". Asking the factual question (what records were analysed?)
 * and applying the precedence in code removes that conflation, and makes precedence free to
 * change and retroactive: editing the sheet re-derives every stored study without a model call.
 *
 * The sheet is domain data (ADR-004): it lives in `taxonomy/classify-sheet_v1.json`, names
 * design codes that are validated against the LOADED taxonomy, and nothing here hardcodes a
 * code. Pure functions only — no node APIs, so the web app can import this module.
 */

import { z } from "zod";
import type { DesignCode, DesignFit, DesignObservations, Taxonomy } from "./types";

export const DESIGN_OBSERVATION_VALUES = {
  randomized_allocation: ["yes", "no", "unclear"],
  synthesises_published_studies: ["yes", "no", "unclear"],
  results_modelled: ["yes", "no", "unclear"],
  data_source: ["claims_or_pbm", "registry_or_ehr", "trial_collected", "survey", "published_literature", "unclear"],
  has_followup: ["yes", "no", "unclear"],
} as const satisfies { [K in keyof DesignObservations]: readonly DesignObservations[K][] };

export type DesignObservationField = keyof DesignObservations;

export interface DesignSheetRow {
  id: string;
  /** Every listed field must hold one of the listed values. `unclear` matches only if listed. */
  when: Partial<{ [K in DesignObservationField]: DesignObservations[K][] }>;
  then: DesignCode;
  fit: Exclude<DesignFit, "poor">;
  reason: string;
  status: "ratified" | "provisional" | "open";
}

export interface DesignSheet {
  version: string;
  taxonomy_version: string;
  rows: DesignSheetRow[];
  /** Row id recorded when no row fits and the model's nearest code is used. */
  fallback_id: string;
}

export class DesignSheetValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid classification sheet:\n  - ${issues.join("\n  - ")}`);
    this.name = "DesignSheetValidationError";
    this.issues = issues;
  }
}

const fields = Object.keys(DESIGN_OBSERVATION_VALUES) as DesignObservationField[];

const rowSchema = z
  .object({
    id: z.string().trim().min(1),
    when: z.record(z.string(), z.array(z.string()).min(1)),
    then: z.string().trim().min(1),
    fit: z.enum(["exact", "approximate"]),
    reason: z.string().trim().min(1),
    status: z.enum(["ratified", "provisional", "open"]),
  })
  .passthrough();

const sheetSchema = z
  .object({
    version: z.string().trim().min(1),
    taxonomy_version: z.string().trim().min(1),
    fallback_id: z.string().trim().min(1),
    rows: z.array(rowSchema).min(1),
  })
  .passthrough();

/** Parses and validates a sheet against the loaded taxonomy. Throws naming every problem. */
export function loadDesignSheet(json: unknown, taxonomy: Taxonomy): DesignSheet {
  const parsed = sheetSchema.safeParse(json);
  if (!parsed.success) {
    throw new DesignSheetValidationError(parsed.error.issues.map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`));
  }
  const issues: string[] = [];
  const designCodes = new Set(taxonomy.designs.map((d) => d.code));
  const seen = new Set<string>();
  if (parsed.data.taxonomy_version !== taxonomy.version) {
    issues.push(`taxonomy_version "${parsed.data.taxonomy_version}" does not match the loaded taxonomy "${taxonomy.version}"`);
  }
  for (const row of parsed.data.rows) {
    if (seen.has(row.id)) issues.push(`rows: duplicate id "${row.id}"`);
    seen.add(row.id);
    if (!designCodes.has(row.then)) issues.push(`${row.id}: unknown design code "${row.then}"`);
    const keys = Object.keys(row.when);
    if (keys.length === 0) issues.push(`${row.id}: "when" names no field; a row that always matches belongs as the fallback`);
    for (const key of keys) {
      if (!(fields as string[]).includes(key)) {
        issues.push(`${row.id}: unknown observation field "${key}"`);
        continue;
      }
      const allowed = DESIGN_OBSERVATION_VALUES[key as DesignObservationField] as readonly string[];
      for (const v of row.when[key]!) {
        if (!allowed.includes(v)) issues.push(`${row.id}: ${key} has no value "${v}"`);
      }
    }
  }
  if (seen.has(parsed.data.fallback_id)) issues.push(`fallback_id "${parsed.data.fallback_id}" collides with a row id`);
  if (issues.length > 0) throw new DesignSheetValidationError(issues);

  return {
    version: parsed.data.version,
    taxonomy_version: parsed.data.taxonomy_version,
    fallback_id: parsed.data.fallback_id,
    rows: parsed.data.rows.map((r) => ({
      id: r.id,
      when: r.when as DesignSheetRow["when"],
      then: r.then,
      fit: r.fit,
      reason: r.reason,
      status: r.status,
    })),
  };
}

export interface DesignVerdict {
  design: DesignCode;
  fit: DesignFit;
  rule: string;
}

function rowMatches(row: DesignSheetRow, obs: DesignObservations): boolean {
  for (const field of Object.keys(row.when) as DesignObservationField[]) {
    const allowed = row.when[field] as readonly string[] | undefined;
    if (allowed === undefined) continue;
    if (!allowed.includes(obs[field])) return false;
  }
  return true;
}

/**
 * Walks the ladder. First matching row wins. When nothing fits, the model's own nearest code is
 * used with fit `poor` (C-06). The study stays in the matrix: parking it would move evidence out
 * of a cell and manufacture a false gap (FM-3), so a poor fit is recorded, not hidden.
 */
export function applyDesignSheet(sheet: DesignSheet, obs: DesignObservations, modelDesign: DesignCode): DesignVerdict {
  for (const row of sheet.rows) {
    if (rowMatches(row, obs)) return { design: row.then, fit: row.fit, rule: row.id };
  }
  return { design: modelDesign, fit: "poor", rule: sheet.fallback_id };
}
