#!/usr/bin/env node
// Runs every search gold case live and writes one run file per case.
//
//   NCBI_EMAIL=you@example.com pnpm exec tsx packages/pipeline/src/searchgold/cli.ts \
//     --cases eval/search/cases --out eval/search/runs/live-$(date +%F)
//
// Optional: NCBI_API_KEY (10 requests/second instead of 3), --cap <n> (default 300),
// --case <case_id> to run one case. Then score with packages/eval/src/search/cli.ts.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTaxonomy } from "@egm/shared";
import { createHttp } from "../retrieval/http";
import { createNcbiRateLimiter, createTokenBucket } from "../retrieval/rateLimit";
import { loadBiosimilarFixture } from "../synonyms/purpleBook";
import type { SearchGoldCaseInput, SearchRunOut } from "./runSearchGold";
import { runSearchGoldCase } from "./runSearchGold";

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function main(argv: string[]): Promise<number> {
  const casesDir = flag(argv, "cases");
  const outDir = flag(argv, "out");
  const email = process.env.NCBI_EMAIL;
  if (!casesDir || !outDir || !email) {
    console.error("usage: NCBI_EMAIL=you@example.com cli.ts --cases <dir> --out <dir> [--cap 300] [--case <id>]");
    return 1;
  }
  const apiKey = process.env.NCBI_API_KEY;
  const capFlag = flag(argv, "cap");
  const only = flag(argv, "case");
  const taxonomy = loadTaxonomy(JSON.parse(readFileSync(new URL("../../../../taxonomy/taxonomy_v1.json", import.meta.url), "utf8")));
  const fixture = loadBiosimilarFixture();
  const http = createHttp();
  const pubmedRateLimit = createNcbiRateLimiter(Boolean(apiKey));
  const ctgovRateLimit = createTokenBucket({ ratePerSec: 2 });
  mkdirSync(outDir, { recursive: true });

  const files = readdirSync(casesDir).filter((f) => f.endsWith(".json")).sort();
  for (const f of files) {
    const gold = JSON.parse(readFileSync(join(casesDir, f), "utf8")) as SearchGoldCaseInput;
    if (only && gold.case_id !== only) continue;
    process.stderr.write(`running ${gold.case_id} ... `);
    let run: SearchRunOut;
    try {
      run = await runSearchGoldCase(gold, {
        http,
        pubmedConfig: { tool: "evidence-gap-mapper", email, ...(apiKey ? { apiKey } : {}) },
        taxonomy,
        fixture,
        pubmedRateLimit,
        ctgovRateLimit,
        ...(capFlag ? { cap: Number(capFlag) } : {}),
      });
    } catch (err) {
      process.stderr.write(`failed: ${err instanceof Error ? err.message : String(err)}\n`);
      process.stderr.write("Nothing was written for this case. Check your network and NCBI_EMAIL, then run it again with --case.\n");
      return 1;
    }
    writeFileSync(join(outDir, `${gold.case_id}.json`), `${JSON.stringify(run, null, 2)}\n`, "utf8");
    const within = run.queries.reduce((n, q) => n + (q.gold_ids_within_cap?.length ?? 0), 0);
    process.stderr.write(`${within} gold ID hits inside the cap\n`);
  }
  return 0;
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
