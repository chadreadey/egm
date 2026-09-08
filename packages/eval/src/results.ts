/**
 * Append-only results log (EGM-14 / eval-framework.md: "Results append to eval/results.jsonl
 * — never overwrite; the trend line is the story."). One JSON object per line.
 */

import { existsSync, readFileSync, appendFileSync } from "node:fs";
import type { EvalResult } from "./types";

export class ResultsFileError extends Error {}

/**
 * Appends `result` as one line to the JSONL file at `path`, creating it if absent. Refuses
 * (throws `ResultsFileError`) if the file exists but is not valid JSONL — this file is the
 * project's trend line and a corrupt write must never happen silently.
 */
export function appendResult(path: string, result: EvalResult): void {
  if (existsSync(path)) {
    const content = readFileSync(path, "utf8");
    const lines = content.split("\n").filter((l) => l.trim() !== "");
    for (const [i, line] of lines.entries()) {
      try {
        JSON.parse(line);
      } catch {
        throw new ResultsFileError(`${path} is not valid JSONL (line ${i + 1} does not parse as JSON) — refusing to append`);
      }
    }
  }
  appendFileSync(path, `${JSON.stringify(result)}\n`, "utf8");
}
