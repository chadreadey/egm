#!/usr/bin/env node
/**
 * `egm-eval` CLI (EGM-13/14/15/16-hook):
 *
 *   egm-eval ingest <xlsx> --out <json>
 *   egm-eval score --run <run.json> --case <gold.json> [--results eval/results.jsonl]
 *                  [--report out.md] [--bypass-cache] [--pipeline-version <v>]
 */

import { readFileSync, writeFileSync } from "node:fs";
import type { GoldCase, MapRun } from "@egm/shared";
import { defaultTaxonomy, ingestWorkbook } from "./ingest";
import { scoreRun } from "./score";
import { renderMissReport } from "./diffReport";
import { appendResult } from "./results";

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | true>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags.set(name, next);
        i++;
      } else {
        flags.set(name, true);
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function flagString(flags: Map<string, string | true>, name: string): string | undefined {
  const v = flags.get(name);
  return typeof v === "string" ? v : undefined;
}

async function runIngest(args: ParsedArgs): Promise<number> {
  const xlsxPath = args.positionals[0];
  if (xlsxPath === undefined) {
    console.error("usage: egm-eval ingest <xlsx> --out <json>");
    return 1;
  }
  const outPath = flagString(args.flags, "out");
  if (outPath === undefined) {
    console.error("--out <json> is required");
    return 1;
  }

  try {
    const { case: goldCase, warnings } = await ingestWorkbook(xlsxPath);
    writeFileSync(outPath, `${JSON.stringify(goldCase, null, 2)}\n`, "utf8");
    for (const w of warnings) console.warn(`warning: ${w}`);
    console.log(`Wrote ${outPath} (case_id: ${goldCase.case_id})`);
    return 0;
  } catch (err) {
    if (err instanceof Error) console.error(err.message);
    else console.error(String(err));
    return 1;
  }
}

async function runScore(args: ParsedArgs): Promise<number> {
  const runPath = flagString(args.flags, "run");
  const casePath = flagString(args.flags, "case");
  if (runPath === undefined || casePath === undefined) {
    console.error("usage: egm-eval score --run <run.json> --case <gold.json> [--results eval/results.jsonl] [--report out.md] [--bypass-cache]");
    return 1;
  }

  // --bypass-cache: documented no-op placeholder for the ADR-018 variance harness (EGM-16).
  // This unit exposes the flag so the harness's CLI surface is stable; it does not itself
  // re-run the LLM or touch any cache — that's the variance harness's job, not the scorer's.
  if (args.flags.has("bypass-cache")) {
    console.warn("--bypass-cache: accepted as a placeholder for the future variance harness (ADR-018); this run does not call the LLM and ignores it otherwise.");
  }

  const run = JSON.parse(readFileSync(runPath, "utf8")) as MapRun;
  const gold = JSON.parse(readFileSync(casePath, "utf8")) as GoldCase;
  const taxonomy = defaultTaxonomy();

  const pipelineVersion = flagString(args.flags, "pipeline-version");
  const result = scoreRun(run, gold, taxonomy, pipelineVersion !== undefined ? { pipeline_version: pipelineVersion } : {});

  console.log(JSON.stringify(result, null, 2));

  const resultsPath = flagString(args.flags, "results");
  if (resultsPath !== undefined) {
    appendResult(resultsPath, result);
    console.error(`Appended to ${resultsPath}`);
  }

  const reportPath = flagString(args.flags, "report");
  if (reportPath !== undefined) {
    writeFileSync(reportPath, renderMissReport(result), "utf8");
    console.error(`Wrote ${reportPath}`);
  }

  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);

  if (command === "ingest") return runIngest(args);
  if (command === "score") return runScore(args);

  console.error("usage: egm-eval <ingest|score> ...");
  return 1;
}

const isMain = (() => {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === new URL(entry, "file://").href;
})();

if (isMain) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
