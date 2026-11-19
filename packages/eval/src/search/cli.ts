#!/usr/bin/env node
/**
 * Scores a folder of search runs against the search gold cases.
 *
 *   pnpm exec tsx packages/eval/src/search/cli.ts \
 *     --cases eval/search/cases --runs eval/search/runs/<run-folder> \
 *     [--report out.md] [--json out.json] [--title "..."]
 *
 * Runs are matched to cases by case_id. A case with no run is listed and skipped, never scored
 * as zero.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scoreSearchGold } from "./score";
import { renderSearchReport } from "./report";
import type { SearchGoldCase, SearchRun } from "./types";

function readJsonDir<T>(dir: string): T[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as T);
}

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function main(argv: string[]): number {
  const casesDir = flag(argv, "cases");
  const runsDir = flag(argv, "runs");
  if (casesDir === undefined || runsDir === undefined) {
    console.error("usage: cli.ts --cases <dir> --runs <dir> [--report out.md] [--json out.json] [--title text]");
    return 1;
  }
  const cases = readJsonDir<SearchGoldCase>(casesDir);
  const runs = new Map(readJsonDir<SearchRun>(runsDir).map((r) => [r.case_id, r]));
  const pairs: { gold: SearchGoldCase; run: SearchRun }[] = [];
  for (const gold of cases) {
    const run = runs.get(gold.case_id);
    if (run === undefined) console.warn(`no run for ${gold.case_id}; skipped`);
    else pairs.push({ gold, run });
  }
  const report = scoreSearchGold(pairs);
  const title = flag(argv, "title") ?? `Search recall: ${runsDir}`;
  const md = renderSearchReport(report, title);
  const reportPath = flag(argv, "report");
  const jsonPath = flag(argv, "json");
  if (reportPath) writeFileSync(reportPath, md, "utf8");
  if (jsonPath) writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  if (!reportPath) process.stdout.write(md);
  return 0;
}

const isMain = (() => {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === new URL(entry, "file://").href;
})();

if (isMain) process.exitCode = main(process.argv.slice(2));
