/** Test-only helpers. Not exported from the package index. */

import { readFileSync } from "node:fs";
import type { Geography, Population, Study } from "../types";
import { loadTaxonomy } from "../taxonomy";
import type { Taxonomy } from "../types";

function readJson(url: URL): unknown {
  return JSON.parse(readFileSync(url, "utf8")) as unknown;
}

/** The real shipped taxonomy, read from disk - not a copy that can drift. */
export function rawTaxonomyV1(): unknown {
  return readJson(new URL("../../../../taxonomy/taxonomy_v1.json", import.meta.url));
}

export function rawTaxonomyVTest(): unknown {
  return readJson(new URL("./taxonomy_vTEST.json", import.meta.url));
}

export function taxonomyV1(): Taxonomy {
  return loadTaxonomy(rawTaxonomyV1());
}

export function taxonomyVTest(): Taxonomy {
  return loadTaxonomy(rawTaxonomyVTest());
}

export interface StudyOverrides {
  population?: Population;
  geography?: Geography;
  indication?: string;
  include?: boolean;
  needs_review?: boolean;
  supersedes?: string;
  classified?: boolean;
}

/** Minimal countable study; every field the matrix reads is explicit. */
export function makeStudy(
  id: string,
  design: string,
  outcomes: string[],
  overrides: StudyOverrides = {},
): Study {
  const study: Study = {
    id,
    title: `Study ${id}`,
    source: "test",
    source_tier: "indexed",
    screen: { include: overrides.include ?? true, reason: "test fixture" },
    needs_review: overrides.needs_review ?? false,
  };
  if (overrides.classified !== false) {
    study.classification = {
      design,
      outcomes,
      population: overrides.population ?? "mixed",
      geography: overrides.geography ?? "multinational",
      indication: overrides.indication ?? "Crohn's disease",
    };
  }
  if (overrides.supersedes !== undefined) study.supersedes = overrides.supersedes;
  return study;
}

/** A subject the v1 biologics profile fully applies to (all 8 rows). */
export const BIOLOGIC_SUBJECT = { modality: "biosimilar", has_substitutable_alternative: true } as const;

/** A subject v1's IMM row does not apply to (ADR-012). */
export const SMALL_MOLECULE_SUBJECT = {
  modality: "small_molecule",
  has_substitutable_alternative: false,
} as const;
