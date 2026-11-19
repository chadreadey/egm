// Loads the classification sheet file (taxonomy/classify-sheet_v1.json) and hashes it for run
// provenance — the node half of @egm/shared's designSheet.ts, which stays free of node APIs.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDesignSheet, type Taxonomy } from "@egm/shared";
import { promptHash } from "../llm/index.js";
import type { LoadedDesignSheet } from "./classify.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Repo root `taxonomy/classify-sheet_v1.json`: packages/pipeline/src/stages -> ../../../../taxonomy. */
export const DEFAULT_DESIGN_SHEET_PATH = path.resolve(here, "../../../../taxonomy/classify-sheet_v1.json");

/** Reads, validates against `taxonomy`, and hashes a classification sheet file. Throws
 * DesignSheetValidationError naming every problem. */
export function loadDesignSheetFile(taxonomy: Taxonomy, filePath: string = DEFAULT_DESIGN_SHEET_PATH): LoadedDesignSheet {
  const raw = readFileSync(filePath, "utf8");
  return { sheet: loadDesignSheet(JSON.parse(raw), taxonomy), hash: promptHash(raw, "") };
}

/** Which classify contract a deployment runs. `EGM_CLASSIFY_PROMPT=v1` keeps the old
 * model-picks-the-code prompt (a kill switch, and the "before" arm of the eval); anything else,
 * including unset, runs v2 with the classification sheet. */
export function classifyPromptVersion(env: Record<string, string | undefined>): "v1" | "v2" {
  return env.EGM_CLASSIFY_PROMPT?.trim().toLowerCase() === "v1" ? "v1" : "v2";
}
