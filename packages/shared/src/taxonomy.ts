/**
 * Taxonomy loader + applicability predicates.
 *
 * Governing docs: docs/01-architecture/data-model.md ("Taxonomy"),
 * ADR-004 (taxonomy is versioned data; membership is validated against the LOADED
 * file, never a hardcoded list), ADR-007 (primary-evidence column set),
 * ADR-012 (`applies_to`; inapplicable rows are suppressed, not drawn empty).
 *
 * Nothing in this module hardcodes an outcome or design code.
 */

import { z } from "zod";
import type {
  AppliesTo,
  DesignCode,
  OutcomeCode,
  Taxonomy,
  TaxonomyDesign,
  TaxonomyOutcome,
} from "./types";

/** Thrown by {@link loadTaxonomy}. `issues` are human-readable, one per problem, each naming its entry. */
export class TaxonomyValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid taxonomy:\n  - ${issues.join("\n  - ")}`);
    this.name = "TaxonomyValidationError";
    this.issues = issues;
  }
}

const nonEmpty = (field: string) => z.string().trim().min(1, { message: `${field} must be a non-empty string` });

/**
 * Taxonomy files carry authoring metadata the code does not model (`rationale`,
 * `special_status`, `facets`, `notes`, ...). Unknown keys are preserved-by-ignoring
 * rather than rejected: the file is domain-owned and grows without code changes (ADR-004).
 */
const appliesToObjectSchema = z
  .object({
    modality: z.array(nonEmpty("modality entry")).min(1).optional(),
    has_substitutable_alternative: z.boolean().optional(),
    comment: z.string().optional(),
  })
  .passthrough();

const appliesToSchema = z.union([z.literal("all"), appliesToObjectSchema]);

const outcomeSchema = z
  .object({
    code: nonEmpty("code"),
    label: nonEmpty("label"),
    definition: nonEmpty("definition"),
    examples: z.array(z.string()).optional(),
    boundary: z.string().optional(),
    search_terms: nonEmpty("search_terms").optional(),
    applies_to: appliesToSchema,
    mutually_exclusive_with: nonEmpty("mutually_exclusive_with").optional(),
  })
  .passthrough();

const designSchema = z
  .object({
    code: nonEmpty("code"),
    label: nonEmpty("label"),
    definition: nonEmpty("definition"),
    boundary: z.string().optional(),
    primary_evidence: z.boolean(),
    suppresses_gap: z.boolean().optional(),
    payer_relevant: z.boolean().optional(),
    synthesis: z.boolean().optional(),
  })
  .passthrough();

const taxonomySchema = z
  .object({
    version: nonEmpty("version"),
    profile: nonEmpty("profile"),
    outcomes: z.array(outcomeSchema).min(1, { message: "outcomes must contain at least one row" }),
    designs: z.array(designSchema).min(1, { message: "designs must contain at least one column" }),
    gap_rules: z
      .object({
        primary_evidence_columns: z.array(nonEmpty("primary_evidence_columns entry")),
        non_suppressing_columns: z.array(nonEmpty("non_suppressing_columns entry")),
      })
      .passthrough(),
  })
  .passthrough();

type ParsedTaxonomy = z.infer<typeof taxonomySchema>;
type ParsedOutcome = z.infer<typeof outcomeSchema>;
type ParsedDesign = z.infer<typeof designSchema>;

/** Best-effort label for a zod issue path, so an error names the offending entry, not just `outcomes.4`. */
function nameFor(json: unknown, path: ReadonlyArray<string | number>): string {
  const segments: string[] = [];
  let cursor: unknown = json;
  for (const key of path) {
    if (typeof key === "number" && Array.isArray(cursor)) {
      const item: unknown = cursor[key];
      const code =
        item && typeof item === "object" && typeof (item as { code?: unknown }).code === "string"
          ? (item as { code: string }).code
          : undefined;
      segments.push(code ? `[${key}] (${code})` : `[${key}]`);
      cursor = item;
    } else {
      segments.push(segments.length === 0 ? String(key) : `.${String(key)}`);
      cursor =
        cursor && typeof cursor === "object" ? (cursor as Record<string, unknown>)[String(key)] : undefined;
    }
  }
  return segments.join("").replace(/\.\[/g, "[") || "<root>";
}

function duplicates(codes: readonly string[]): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const code of codes) {
    if (seen.has(code)) dupes.add(code);
    seen.add(code);
  }
  return [...dupes];
}

function toAppliesTo(raw: z.infer<typeof appliesToSchema>): AppliesTo {
  if (raw === "all") return "all";
  // Rebuilt field-by-field: `exactOptionalPropertyTypes` forbids assigning `T | undefined`
  // to an optional property, so absent stays absent.
  const out: Exclude<AppliesTo, "all"> = {};
  if (raw.modality !== undefined) out.modality = raw.modality;
  if (raw.has_substitutable_alternative !== undefined) {
    out.has_substitutable_alternative = raw.has_substitutable_alternative;
  }
  if (raw.comment !== undefined) out.comment = raw.comment;
  return out;
}

function toOutcome(raw: ParsedOutcome): TaxonomyOutcome {
  const out: TaxonomyOutcome = {
    code: raw.code,
    label: raw.label,
    definition: raw.definition,
    applies_to: toAppliesTo(raw.applies_to),
  };
  if (raw.examples !== undefined) out.examples = raw.examples;
  if (raw.boundary !== undefined) out.boundary = raw.boundary;
  if (raw.search_terms !== undefined) out.search_terms = raw.search_terms;
  if (raw.mutually_exclusive_with !== undefined) out.mutually_exclusive_with = raw.mutually_exclusive_with;
  return out;
}

function toDesign(raw: ParsedDesign): TaxonomyDesign {
  const out: TaxonomyDesign = {
    code: raw.code,
    label: raw.label,
    definition: raw.definition,
    primary_evidence: raw.primary_evidence,
  };
  if (raw.boundary !== undefined) out.boundary = raw.boundary;
  if (raw.suppresses_gap !== undefined) out.suppresses_gap = raw.suppresses_gap;
  if (raw.payer_relevant !== undefined) out.payer_relevant = raw.payer_relevant;
  if (raw.synthesis !== undefined) out.synthesis = raw.synthesis;
  return out;
}

/** Cross-entry rules zod's shape check cannot express. Every message names its entry. */
function crossValidate(parsed: ParsedTaxonomy): string[] {
  const issues: string[] = [];

  const outcomeCodes = parsed.outcomes.map((o) => o.code);
  const designCodes = parsed.designs.map((d) => d.code);

  for (const code of duplicates(outcomeCodes)) {
    issues.push(`outcomes: duplicate outcome code "${code}"`);
  }
  for (const code of duplicates(designCodes)) {
    issues.push(`designs: duplicate design code "${code}"`);
  }

  const designSet = new Set(designCodes);
  const outcomeSet = new Set(outcomeCodes);

  for (const [i, code] of parsed.gap_rules.primary_evidence_columns.entries()) {
    if (!designSet.has(code)) {
      issues.push(`gap_rules.primary_evidence_columns[${i}]: unknown design code "${code}"`);
    }
  }
  for (const [i, code] of parsed.gap_rules.non_suppressing_columns.entries()) {
    if (!designSet.has(code)) {
      issues.push(`gap_rules.non_suppressing_columns[${i}]: unknown design code "${code}"`);
    }
  }
  for (const dupe of duplicates(parsed.gap_rules.primary_evidence_columns)) {
    issues.push(`gap_rules.primary_evidence_columns: duplicate design code "${dupe}"`);
  }

  // Ruling 1: gap_rules.primary_evidence_columns is the authority; the per-design flag must
  // agree with it or the file is rejected — two sources of truth that can drift are worse
  // than one.
  const primarySet = new Set(parsed.gap_rules.primary_evidence_columns);
  for (const [i, design] of parsed.designs.entries()) {
    const listed = primarySet.has(design.code);
    if (design.primary_evidence !== listed) {
      issues.push(
        `designs[${i}] (${design.code}): primary_evidence=${design.primary_evidence} disagrees with gap_rules.primary_evidence_columns`,
      );
    }
    // Ruling 2: a payer-relevant column must be primary evidence — a payer gap is a claim
    // about missing observed evidence, and non-suppressing columns cannot carry that claim.
    if (design.payer_relevant === true && !listed) {
      issues.push(
        `designs[${i}] (${design.code}): payer_relevant requires membership in gap_rules.primary_evidence_columns`,
      );
    }
    // Ruling 3: a synthesis column summarizes primary evidence; it cannot be primary evidence.
    if (design.synthesis === true && listed) {
      issues.push(
        `designs[${i}] (${design.code}): synthesis requires a column outside gap_rules.primary_evidence_columns`,
      );
    }
  }

  for (const [i, outcome] of parsed.outcomes.entries()) {
    const partner = outcome.mutually_exclusive_with;
    if (partner !== undefined && !outcomeSet.has(partner)) {
      issues.push(
        `outcomes[${i}] (${outcome.code}): mutually_exclusive_with references unknown outcome code "${partner}"`,
      );
    }
  }

  return issues;
}

/**
 * Parse and validate a taxonomy document. Throws {@link TaxonomyValidationError} naming
 * every offending entry rather than failing on the first problem.
 */
export function loadTaxonomy(json: unknown): Taxonomy {
  const result = taxonomySchema.safeParse(json);
  if (!result.success) {
    throw new TaxonomyValidationError(
      result.error.issues.map((issue) => `${nameFor(json, issue.path)}: ${issue.message}`),
    );
  }

  const crossIssues = crossValidate(result.data);
  if (crossIssues.length > 0) throw new TaxonomyValidationError(crossIssues);

  return {
    version: result.data.version,
    profile: result.data.profile,
    outcomes: result.data.outcomes.map(toOutcome),
    designs: result.data.designs.map(toDesign),
    gap_rules: {
      primary_evidence_columns: [...result.data.gap_rules.primary_evidence_columns],
      non_suppressing_columns: [...result.data.gap_rules.non_suppressing_columns],
    },
  };
}

/** The drug (or drug class) a map run is about, as far as row applicability is concerned. */
export interface TaxonomySubject {
  modality?: string;
  has_substitutable_alternative?: boolean;
}

/**
 * Does this outcome row apply to the subject? (ADR-012)
 *
 * `"all"` → true. Object form → every *specified* constraint must hold. A constraint the
 * subject says nothing about is `false`, never a guess: rendering a row we cannot justify
 * manufactures a full row of false gaps by category error.
 */
export function rowApplies(outcome: TaxonomyOutcome, subject: TaxonomySubject): boolean {
  const rule = outcome.applies_to;
  if (rule === "all") return true;

  if (rule.modality !== undefined) {
    if (subject.modality === undefined) return false;
    if (!rule.modality.includes(subject.modality)) return false;
  }
  if (rule.has_substitutable_alternative !== undefined) {
    if (subject.has_substitutable_alternative === undefined) return false;
    if (subject.has_substitutable_alternative !== rule.has_substitutable_alternative) return false;
  }
  return true;
}

/**
 * Is this column a primary-evidence column for gap detection? Authority is
 * `gap_rules.primary_evidence_columns` in the loaded file (ADR-007/ADR-010) — the per-design
 * `primary_evidence` flag is documentation of the same fact.
 */
export function isPrimaryEvidence(taxonomy: Taxonomy, designCode: DesignCode): boolean {
  return taxonomy.gap_rules.primary_evidence_columns.includes(designCode);
}

/** Design codes whose column holds evidence syntheses, read from the taxonomy's `synthesis` flag. */
export function synthesisColumns(taxonomy: Taxonomy): DesignCode[] {
  return taxonomy.designs.filter((d) => d.synthesis === true).map((d) => d.code);
}

export function isValidOutcome(taxonomy: Taxonomy, code: OutcomeCode): boolean {
  return taxonomy.outcomes.some((o) => o.code === code);
}

export function isValidDesign(taxonomy: Taxonomy, code: DesignCode): boolean {
  return taxonomy.designs.some((d) => d.code === code);
}

/** Rows that survive `applies_to` for this subject, in taxonomy order (ADR-012). */
export function applicableOutcomes(taxonomy: Taxonomy, subject: TaxonomySubject): TaxonomyOutcome[] {
  return taxonomy.outcomes.filter((o) => rowApplies(o, subject));
}
