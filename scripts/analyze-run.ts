#!/usr/bin/env tsx
// Run diagnostics: what a stored MapRun says about how the pipeline actually performed.
//
// Motivating case: the first Sonnet 5 runs. Diagnosing them meant a human reading run JSON by
// hand, which does not scale to "is this better than last week" and does not produce anything a
// domain partner can redline.
//
// What this answers today (all of it derivable from a stored run, no model calls):
//   - retrieval reach, including how much each query matched but never fetched
//   - which screening-sheet rows actually fire, and how often `unclear` parks a record
//   - the per-field `unclear` rate — the number that says whether a prompt definition is too thin
//   - classification spread and confidence
//   - the matrix, RECOMPUTED here via the shared pure function rather than reimplemented
//   - gaps, and whether synthesis withheld them
//   - a review sample per rule: the records a domain partner reads to rule on a provisional row
//
// What it does NOT answer: whether any observation is CORRECT. That needs the labelled gold set
// (prompt-contracts-v2.md, Phase 4) and the eval harness in packages/eval. Distribution is not
// accuracy, and this report must never be read as if it were.
//
// Usage:
//   pnpm analyze-run --latest                 the most recent run on the server
//   pnpm analyze-run <run-id>                 a specific run on the server
//   pnpm analyze-run <run.json>               a run saved to disk
//   ... [--sample N] [--save <file>]
//
// Auditing a run must not require a browser and a copy-paste. The server already serves the
// whole run at GET /api/runs/:id and already supports `Authorization: Basic` for scripted
// clients (server.ts), so this reads it directly. Credentials come from the environment and are
// never printed, never written to disk, and never passed on the command line:
//
//   EGM_API_URL    default https://egm-production.up.railway.app
//   EGM_API_USER   falls back to EGM_BASIC_AUTH_USER
//   EGM_API_PASS   falls back to EGM_BASIC_AUTH_PASS
//
// `.env` at the repo root is read for those three when they are not already set, so a local
// checkout that can already run the app can already audit it.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { retrievalCoverage, buildMatrix, loadTaxonomy, type MapRun, type Study, type Taxonomy, type TaxonomySubject } from "../packages/shared/src/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/** The subject the M1 pipeline builds its matrix for (mirrors runPipeline.ts's
 * M1_TAXONOMY_SUBJECT). Kept in sync by hand — a run does not persist its subject, so a report
 * built on the wrong one would silently mis-state which rows apply. */
const M1_SUBJECT: TaxonomySubject = { modality: "biosimilar", has_substitutable_alternative: true };

/** The single-page ceiling retrieval had before EGM-37 (20 PMIDs per esearch, 20 per
 * ClinicalTrials.gov page). Runs recorded since carry `fetched_count` and `cap` per query and are
 * reported from those; this constant only stands in for older runs, which recorded `hit_count`
 * alone, so their truncation is inferred rather than measured — the report says which. */
const LEGACY_FETCH_CAP = 20;

/** Reads `KEY=value` lines out of the repo's .env without adding a dependency, and without
 * overriding anything already exported in the environment. Values are not logged. */
function envFromDotEnv(): Record<string, string> {
  const file = path.resolve(here, "../.env");
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    out[m[1]!] = m[2]!.trim().replace(/^["']|["']$/g, "").replace(/\s+#.*$/, "");
  }
  return out;
}

interface ApiConfig {
  baseUrl: string;
  headers: Record<string, string>;
}

function apiConfig(): ApiConfig {
  const dotenv = envFromDotEnv();
  const pick = (...names: string[]): string | undefined => {
    for (const n of names) {
      const v = process.env[n] ?? dotenv[n];
      if (v !== undefined && v !== "") return v;
    }
    return undefined;
  };
  const baseUrl = (pick("EGM_API_URL") ?? "https://egm-production.up.railway.app").replace(/\/+$/, "");
  const user = pick("EGM_API_USER", "EGM_BASIC_AUTH_USER");
  const pass = pick("EGM_API_PASS", "EGM_BASIC_AUTH_PASS");
  const headers: Record<string, string> = { accept: "application/json" };
  // The app is open when no password is configured; only send the header when there is one.
  if (pass !== undefined) {
    headers.authorization = `Basic ${Buffer.from(`${user ?? ""}:${pass}`).toString("base64")}`;
  }
  return { baseUrl, headers };
}

async function apiGet<T>(pathname: string): Promise<T> {
  const { baseUrl, headers } = apiConfig();
  const url = `${baseUrl}${pathname}`;
  const res = await fetch(url, { headers });
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `${res.status} from ${url}.\n` +
        "  The server wants credentials this shell does not have. Set EGM_API_USER / EGM_API_PASS\n" +
        "  (or EGM_BASIC_AUTH_USER / EGM_BASIC_AUTH_PASS) in the environment or in .env — the same\n" +
        "  values the deployment uses.",
    );
  }
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${url}`);
  return (await res.json()) as T;
}

/** The run list is newest-first from the API's own ordering; `--latest` takes the most recent
 * one that actually produced a run body, so a queued-but-not-started run does not shadow it. */
async function latestRunId(): Promise<string> {
  const runs = await apiGet<Array<{ id: string; status: string; created_at: string }>>("/api/runs");
  const usable = runs.filter((r) => r.status !== "queued");
  const pick = usable[0] ?? runs[0];
  if (pick === undefined) throw new Error("the server has no runs");
  console.log(`(latest: ${pick.id}  ${pick.status}  ${pick.created_at})`);
  return pick.id;
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A source is a file on disk, a run id, or --latest. Files win when both could match, so a
 * saved run is always readable offline. */
async function resolveRun(source: string | undefined, latest: boolean): Promise<MapRun> {
  if (latest) return apiGet<MapRun>(`/api/runs/${await latestRunId()}`);
  if (source === undefined) throw new Error("no run given");
  const asFile = path.resolve(process.cwd(), source);
  if (existsSync(asFile)) return JSON.parse(readFileSync(asFile, "utf8")) as MapRun;
  if (RUN_ID.test(source)) return apiGet<MapRun>(`/api/runs/${source}`);
  throw new Error(`"${source}" is neither a file that exists nor a run id`);
}

const OBSERVATION_FIELDS = ["record_type", "human_subjects", "drug_role", "evidence_type", "results"] as const;

function pct(n: number, of: number): string {
  return of === 0 ? "—" : `${((n / of) * 100).toFixed(0)}%`;
}

function bar(n: number, of: number, width = 24): string {
  if (of === 0) return "";
  return "█".repeat(Math.round((n / of) * width));
}

function heading(title: string): void {
  console.log(`\n${title}\n${"─".repeat(title.length)}`);
}

function countBy<T>(items: T[], key: (item: T) => string | undefined): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    if (k === undefined) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return new Map([...counts.entries()].sort((a, b) => b[1] - a[1]));
}

function loadTaxonomyForRun(run: MapRun): Taxonomy {
  // A run records its taxonomy VERSION, not the taxonomy itself. Loading the repo's current file
  // is right for a fresh run and wrong for an old one — say so rather than quietly comparing a
  // run against rules it never ran under.
  const taxonomy = loadTaxonomy(JSON.parse(readFileSync(path.resolve(here, "../taxonomy/taxonomy_v1.json"), "utf8")));
  if (run.taxonomy_version !== taxonomy.version) {
    console.log(
      `\n!  This run used taxonomy ${run.taxonomy_version}; the repo now has ${taxonomy.version}.\n` +
        `   The matrix below is recomputed under ${taxonomy.version}, so it may differ from what the run produced.`,
    );
  }
  return taxonomy;
}

function reportHeader(run: MapRun): void {
  heading("Run");
  console.log(`id          ${run.id}`);
  console.log(`created     ${run.created_at}`);
  console.log(`subjects    ${(run.input?.subjects ?? []).join(", ")}`);
  if (run.input?.context) console.log(`context     ${run.input.context}`);
  console.log(`model       ${run.model_id}    taxonomy ${run.taxonomy_version}`);
  console.log(`status      ${run.status}`);
  const t = run.timings ?? {};
  const stages = ["retrieve", "screen", "classify", "matrix", "synthesize", "research_agenda"]
    .filter((s) => typeof t[s] === "number")
    .map((s) => `${s} ${((t[s] as number) / 1000).toFixed(1)}s`);
  if (stages.length > 0) console.log(`timings     ${stages.join("  ")}`);
  if (typeof t.model_retries === "number") console.log(`retries     ${t.model_retries}`);
}

function reportRetrieval(run: MapRun): void {
  heading("Retrieval");
  let matched = 0;
  let cappedQueries = 0;
  let unreadTotal = 0;
  let inferredQueries = 0;
  let cap: number | undefined;
  for (const q of run.queries ?? []) {
    matched += q.hit_count;
    cap ??= q.cap;
    let flag = "";
    if (q.fetched_count !== undefined) {
      // EGM-37 runs measure what was fetched. Capped and unread are different causes with
      // different remedies and are never reported as each other (FM-7).
      const { capped, unread } = retrievalCoverage(q);
      if (capped) cappedQueries += 1;
      unreadTotal += unread;
      const parts: string[] = [];
      if (capped) parts.push(`capped: fetched ${q.fetched_count} of ${q.hit_count}`);
      if (unread > 0) parts.push(`${unread} matched but not read`);
      if (parts.length > 0) flag = `  ← ${parts.join("; ")}`;
    } else if (q.hit_count > LEGACY_FETCH_CAP) {
      // Older runs only counted matches; what they fetched is inferred from the old ceiling.
      inferredQueries += 1;
      flag = `  ← fetched ~${LEGACY_FETCH_CAP} of ${q.hit_count}`;
    }
    console.log(`${String(q.hit_count).padStart(5)}  ${q.source.padEnd(20)} ${q.query_string.slice(0, 80)}${flag}`);
  }
  console.log(`\nmatched across queries   ${matched}`);
  console.log(`candidates in the run    ${run.candidates_count}`);
  const conditioned = `Every "no evidence exists" claim below is conditioned on that.`;
  if (cappedQueries > 0) {
    console.log(
      `\n!  ${cappedQueries} quer${cappedQueries === 1 ? "y" : "ies"} matched more than the ${cap}-record retrieval cap;\n` +
        `   records beyond it never entered this run. ${conditioned}`,
    );
  }
  if (unreadTotal > 0) {
    console.log(
      `\n!  ${unreadTotal} matched record${unreadTotal === 1 ? "" : "s"} inside the cap could not be read from the source and never\n` +
        `   entered this run. Raising the cap will not recover them. ${conditioned}`,
    );
  }
  if (inferredQueries > 0) {
    console.log(
      `\n!  ${inferredQueries} quer${inferredQueries === 1 ? "y" : "ies"} matched more than the ${LEGACY_FETCH_CAP}-record single-page fetch.\n` +
        `   Roughly ${matched - run.candidates_count} matched records never entered this run. ${conditioned}\n` +
        `   (This run predates fetched_count in provenance, so the fetched figures are inferred\n` +
        `   from the old single-page ceiling, not measured.)`,
    );
  }
}

function reportScreening(studies: Study[], sampleSize: number): void {
  heading("Screening");
  const screened = studies.filter((s) => s.screen !== undefined);
  const unscreened = studies.filter((s) => s.screen === undefined);
  const included = screened.filter((s) => s.screen!.include && s.needs_review !== true);
  const parked = screened.filter((s) => s.screen!.include && s.needs_review === true);
  const excluded = screened.filter((s) => !s.screen!.include);

  console.log(`candidates   ${studies.length}`);
  console.log(`included     ${included.length}  ${pct(included.length, studies.length)}   (counts toward the matrix)`);
  console.log(`parked       ${parked.length}  ${pct(parked.length, studies.length)}   (screened in, held for review)`);
  console.log(`excluded     ${excluded.length}  ${pct(excluded.length, studies.length)}`);
  console.log(`unscreened   ${unscreened.length}  ${pct(unscreened.length, studies.length)}   (no decision at all — quarantined)`);

  const byRule = countBy(screened, (s) => s.screen?.rule);
  if (byRule.size > 0) {
    console.log("\nsheet rows that fired");
    for (const [rule, n] of byRule) {
      const example = screened.find((s) => s.screen?.rule === rule)?.screen?.reason ?? "";
      console.log(`  ${rule.padEnd(6)} ${String(n).padStart(4)}  ${pct(n, screened.length).padStart(4)}  ${example.slice(0, 64)}`);
    }
  }

  // The number that says whether a prompt definition is too thin: how often the model could not
  // tell, per field. A field that is unclear far more than its neighbours is a wording problem,
  // not a contract problem (prompt-contracts-v2.md — `unclear` is the uncertainty channel).
  const withObs = screened.filter((s) => s.screen?.observations !== undefined);
  if (withObs.length > 0) {
    console.log(`\n"unclear" rate per observation field  (${withObs.length} records with observations)`);
    for (const field of OBSERVATION_FIELDS) {
      const n = withObs.filter((s) => s.screen!.observations![field] === "unclear").length;
      console.log(`  ${field.padEnd(16)} ${String(n).padStart(4)}  ${pct(n, withObs.length).padStart(4)}  ${bar(n, withObs.length)}`);
    }

    console.log("\nobservation values seen");
    for (const field of OBSERVATION_FIELDS) {
      const values = countBy(withObs, (s) => s.screen!.observations![field]);
      console.log(`  ${field}: ${[...values].map(([v, n]) => `${v} ${n}`).join(", ")}`);
    }
  }

  if (parked.length > 0) {
    // A record can be parked by screening (a sheet row said "review") or later by
    // classification (low confidence, inapplicable row). Classification does not record a
    // `review_reason` today, so falling back to the screening reason would credit the wrong
    // stage — name the gap instead. This is the `review_reason` hole the prompt audit found.
    console.log("\nwhy records were parked");
    const label = (s: Study): string =>
      s.review_reason ?? "(parked after screening — no review_reason recorded; classification does not write one)";
    for (const [reason, n] of countBy(parked, label)) {
      console.log(`  ${String(n).padStart(4)}  ${reason}`);
    }
  }

  // A provisional sheet row is binding until the domain partner rules on it. These are the
  // records she reads to decide — the whole point of putting rule ids on decisions.
  if (sampleSize > 0 && byRule.size > 0) {
    heading(`Review sample (${sampleSize} per rule)`);
    console.log("Each row is a decision a domain partner can accept or redline.\n");
    for (const [rule] of byRule) {
      const matching = screened.filter((s) => s.screen?.rule === rule);
      console.log(`${rule} — ${matching[0]?.screen?.reason ?? ""}  [${matching.length} records]`);
      for (const s of matching.slice(0, sampleSize)) {
        const verdict = !s.screen!.include ? "EXCLUDED" : s.needs_review ? "PARKED  " : "INCLUDED";
        console.log(`  ${verdict}  ${s.id.padEnd(12)} ${s.title.slice(0, 88)}`);
      }
      console.log("");
    }
  }
}

function reportClassification(studies: Study[], taxonomy: Taxonomy): void {
  heading("Classification");
  const classified = studies.filter((s) => s.classification !== undefined);
  console.log(`classified   ${classified.length}`);
  if (classified.length === 0) return;

  const designs = countBy(classified, (s) => s.classification!.design);
  console.log("\ndesign column");
  for (const [code, n] of designs) {
    const label = taxonomy.designs.find((d) => d.code === code)?.label ?? code;
    console.log(`  ${code.padEnd(6)} ${String(n).padStart(4)}  ${label}`);
  }

  const outcomeCounts = new Map<string, number>();
  for (const s of classified) {
    for (const o of s.classification!.outcomes) outcomeCounts.set(o, (outcomeCounts.get(o) ?? 0) + 1);
  }
  console.log("\noutcome rows tagged (a study may fill several)");
  for (const o of taxonomy.outcomes) {
    const n = outcomeCounts.get(o.code) ?? 0;
    console.log(`  ${o.code.padEnd(6)} ${String(n).padStart(4)}  ${bar(n, classified.length, 16).padEnd(16)} ${o.label}`);
  }

  const confs = classified.map((s) => s.classification!.confidence).filter((c): c is number => typeof c === "number");
  if (confs.length > 0) {
    const sorted = [...confs].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    const low = confs.filter((c) => c < 0.5).length;
    console.log(`\nconfidence   median ${median.toFixed(2)}   min ${sorted[0]!.toFixed(2)}   max ${sorted[sorted.length - 1]!.toFixed(2)}   below 0.5: ${low}`);
  }

  for (const facet of ["population", "geography", "indication"] as const) {
    const unclear = classified.filter((s) => String(s.classification![facet]).toLowerCase() === "unclear").length;
    console.log(`${facet.padEnd(12)} unclear ${String(unclear).padStart(4)}  ${pct(unclear, classified.length)}`);
  }
}

function reportMatrix(run: MapRun, taxonomy: Taxonomy): void {
  heading("Matrix (recomputed here — it is a pure function of studies + taxonomy)");
  const matrix = buildMatrix(run.studies ?? [], taxonomy, M1_SUBJECT);
  const states = countBy(matrix.cells, (c) => c.state);
  console.log(`cells        ${matrix.cells.length}   ${[...states].map(([s, n]) => `${s} ${n}`).join("   ")}`);

  const designs = taxonomy.designs.map((d) => d.code);
  const width = Math.max(...designs.map((d) => d.length), 4) + 1;
  console.log(`\n${"".padEnd(8)}${designs.map((d) => d.padEnd(width)).join("")}`);
  const glyph: Record<string, string> = { evidence: "██", partial: "▒▒", gap: "··", not_scoreable: "  " };
  for (const o of taxonomy.outcomes) {
    const row = designs.map((d) => {
      const cell = matrix.cells.find((c) => c.outcome === o.code && c.design === d);
      const mark = cell ? `${glyph[cell.state] ?? "??"}${cell.count > 0 ? String(cell.count) : ""}` : "--";
      return mark.padEnd(width);
    });
    console.log(`${o.code.padEnd(8)}${row.join("")}`);
  }
  console.log("\n██ evidence   ▒▒ partial   ·· gap   (blank) not scoreable   trailing number = studies in cell");

  if (matrix.payer_gap_rows.length > 0) {
    console.log(`\npayer-gap rows (claims column empty): ${matrix.payer_gap_rows.join(", ")}`);
  }
}

function reportSynthesis(run: MapRun): void {
  heading("Gaps and agenda");
  const gaps = run.gaps ?? [];
  console.log(`gap narratives    ${gaps.length}`);
  for (const g of gaps) {
    console.log(`  [${g.gap_type ?? "?"}] ${g.q}`);
  }
  console.log(`research agenda   ${(run.research_agenda ?? []).length} items`);

  const quarantined = run.quarantined_batches ?? [];
  if (quarantined.length > 0) {
    heading("Quarantined batches");
    for (const q of quarantined) {
      console.log(`  ${q.stage.padEnd(12)} ${q.class.padEnd(18)} ${q.record_ids.length} records`);
      console.log(`    ${q.message.slice(0, 160)}`);
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const positional = args.filter((a) => !a.startsWith("--"));
  const flagValue = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };
  const latest = args.includes("--latest");
  const sampleSize = Number(flagValue("--sample") ?? 5);
  const savePath = flagValue("--save");

  // `--sample N` and `--save FILE` consume their value, so it must not be mistaken for the run.
  const consumed = new Set([flagValue("--sample"), flagValue("--save")].filter(Boolean));
  const source = positional.find((a) => !consumed.has(a));

  if (!latest && source === undefined) {
    console.error(
      "usage: pnpm analyze-run [--latest | <run-id> | <run.json>] [--sample N] [--save FILE]\n\n" +
        "  --latest      fetch the most recent run from the server\n" +
        "  <run-id>      fetch that run from the server\n" +
        "  <run.json>    read a run saved to disk\n" +
        "  --sample N    records to list per screening rule (default 5, 0 to skip)\n" +
        "  --save FILE   write the fetched run to FILE, so a later audit needs no network\n\n" +
        "  Server: EGM_API_URL (default https://egm-production.up.railway.app),\n" +
        "  credentials from EGM_API_USER / EGM_API_PASS or EGM_BASIC_AUTH_USER / EGM_BASIC_AUTH_PASS,\n" +
        "  read from the environment or the repo's .env.",
    );
    process.exit(2);
  }

  const run = await resolveRun(source, latest);
  if (savePath !== undefined) {
    writeFileSync(path.resolve(process.cwd(), savePath), JSON.stringify(run, null, 2));
    console.log(`(saved to ${savePath})`);
  }
  const studies = run.studies ?? [];
  const taxonomy = loadTaxonomyForRun(run);

  reportHeader(run);
  reportRetrieval(run);
  reportScreening(studies, sampleSize);
  reportClassification(studies, taxonomy);
  reportMatrix(run, taxonomy);
  reportSynthesis(run);

  console.log(
    "\nThis report describes distribution, never accuracy. Whether these observations are RIGHT\n" +
      "is a gold-set question (prompt-contracts-v2.md Phase 4, packages/eval) and nothing here\n" +
      "answers it.\n",
  );
}

main().catch((err: unknown) => {
  console.error(`\n${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
