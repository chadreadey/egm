#!/usr/bin/env node
/**
 * `egm-eval` CLI (EGM-13/14/15/16-hook):
 *
 *   egm-eval ingest <xlsx> --out <json>
 *   egm-eval score --run <run.json> --case <gold.json> [--results eval/results.jsonl]
 *                  [--report out.md] [--bypass-cache] [--pipeline-version <v>]
 *   egm-eval classify-gold --case <gold.json> --records <records.json> [--prompt v1|v2|both]
 *                  [--profile <provider profile>] [--fetch-abstracts] [--out-dir <dir>]
 *                  [--results eval/results.jsonl] [--repeat <n>]
 *     Classification-only eval with oracle retrieval (classifyGold.ts). Calls the REAL model of
 *     the chosen provider profile (keys from env, as `pnpm dev` reads them).
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHttp, createModelClient, createProfileClient, defaultProfileId, loadDesignSheetFile } from "@egm/pipeline";
import { classifyGoldCase, fetchAbstracts, summarizeClassifyGold, summarizeRepeats, titleOnlyIndexes, type GoldRecord } from "./classifyGold";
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

async function runClassifyGold(args: ParsedArgs): Promise<number> {
  const casePath = flagString(args.flags, "case");
  const recordsPath = flagString(args.flags, "records");
  if (casePath === undefined || recordsPath === undefined) {
    console.error("usage: egm-eval classify-gold --case <gold.json> --records <records.json> [--prompt v1|v2|both] [--profile <id>] [--fetch-abstracts] [--out-dir <dir>] [--results <jsonl>] [--repeat <n>]");
    return 1;
  }
  // eval-framework.md: LLM steps run 3x and report the range. One run cannot tell a prompt
  // effect from sampling noise, so the default is 3; --repeat 1 is for a quick smoke run.
  const repeatArg = flagString(args.flags, "repeat") ?? "3";
  const repeat = Number(repeatArg);
  if (!Number.isInteger(repeat) || repeat < 1) {
    console.error(`--repeat must be a positive integer (got ${repeatArg})`);
    return 1;
  }
  const promptArg = flagString(args.flags, "prompt") ?? "both";
  if (!["v1", "v2", "both"].includes(promptArg)) {
    console.error(`--prompt must be v1, v2 or both (got ${promptArg})`);
    return 1;
  }
  const gold = JSON.parse(readFileSync(casePath, "utf8")) as GoldCase;
  let records = JSON.parse(readFileSync(recordsPath, "utf8")) as GoldRecord[];
  const taxonomy = defaultTaxonomy();

  if (args.flags.has("fetch-abstracts")) {
    const config = {
      tool: process.env.NCBI_TOOL ?? "egm",
      email: process.env.NCBI_EMAIL ?? "",
      ...(process.env.NCBI_API_KEY ? { apiKey: process.env.NCBI_API_KEY } : {}),
    };
    const fetched = await fetchAbstracts(records, { http: createHttp(), config });
    records = fetched.records;
    if (fetched.unfilled.length > 0) {
      console.error(`No abstract for ${fetched.unfilled.join(", ")}: classified from title only (paste text into records.json to change that).`);
    }
  }

  const profileId = flagString(args.flags, "profile") ?? defaultProfileId(process.env);
  let provider: ReturnType<typeof createProfileClient>;
  try {
    provider = createProfileClient(process.env, profileId);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
  const client = createModelClient({ anthropic: provider.client, model: provider.model });
  const outDir = flagString(args.flags, "out-dir");
  if (outDir !== undefined) mkdirSync(outDir, { recursive: true });
  const resultsPath = flagString(args.flags, "results");
  const pipelineVersion = flagString(args.flags, "pipeline-version");

  const arms: Array<"v1" | "v2"> = promptArg === "both" ? ["v1", "v2"] : [promptArg as "v1" | "v2"];
  const titleOnly = titleOnlyIndexes(records);
  for (const arm of arms) {
    const armResults = [];
    for (let k = 1; k <= repeat; k++) {
      const { run, result } = await classifyGoldCase({
        records,
        gold,
        taxonomy,
        client,
        modelId: provider.model_id,
        ...(arm === "v2" ? { designSheet: loadDesignSheetFile(taxonomy) } : {}),
        batchSize: provider.throughput.batch_size,
        concurrency: provider.throughput.concurrency,
        ...(pipelineVersion !== undefined ? { pipelineVersion } : {}),
      });
      armResults.push(result);
      const runLabel = repeat > 1 ? ` run ${k} of ${repeat}` : "";
      const summary = summarizeClassifyGold(`classify-gold ${gold.case_id}, prompt ${arm}${runLabel} (oracle retrieval, LIVE model)`, gold, result, run, { titleOnlyIndexes: titleOnly });
      console.log(`${summary}\n`);
      if (outDir !== undefined) {
        const stem = repeat > 1 ? `classify-gold.${arm}.run${k}` : `classify-gold.${arm}`;
        writeFileSync(path.join(outDir, `${stem}.mapRun.json`), `${JSON.stringify(run, null, 2)}\n`, "utf8");
        writeFileSync(path.join(outDir, `${stem}.md`), `${summary}\n\n${renderMissReport(result)}`, "utf8");
      }
      if (resultsPath !== undefined) appendResult(resultsPath, result);
    }
    const repeats = summarizeRepeats(`classify-gold ${gold.case_id}, prompt ${arm}`, armResults);
    if (repeats !== "") {
      console.log(`${repeats}\n`);
      if (outDir !== undefined) writeFileSync(path.join(outDir, `classify-gold.${arm}.repeats.md`), `${repeats}\n`, "utf8");
    }
  }
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);

  if (command === "ingest") return runIngest(args);
  if (command === "score") return runScore(args);
  if (command === "classify-gold") return runClassifyGold(args);

  console.error("usage: egm-eval <ingest|score|classify-gold> ...");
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
