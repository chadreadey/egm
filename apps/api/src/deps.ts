// Wires the real (non-test) pipeline dependencies for the run lifecycle. Kept separate from
// server.ts so tests can swap this factory for fakes without touching route wiring. Reads keys
// from env only (docs/03-engineering/security-privacy.md).
//
// Model provider is selectable per RUN via a named profile id — "kimi-groq" (default; Kimi K2
// on Groq's free tier), "claude", "openai", or "custom" (generic OpenAI-compatible endpoint —
// Google AI Studio, OpenRouter, etc.); see listProfiles/createProfileClient in @egm/pipeline
// for the full profile registry and .env.example for per-profile key env vars. Because the
// profile is chosen per run (not once at process boot), `createRunPipelineDeps` takes an
// optional profile id and builds a fresh model client for it — this is what lets two queued
// runs use two different providers without restarting the server (see apps/api/src/queue.ts).
//
// `hasAnthropicKey()` (kept under its original name — server.ts imports it by that name and is
// out of scope for this change) is profile-aware: it reports whether the *default* profile's
// required env var is present. Route handlers check it before queuing a pipeline and return 503
// otherwise (see server.ts); a request naming a different (unavailable) profile is checked
// per-profile in server.ts itself via `missingProviderEnvVar(process.env, id)`.
import { classifyPromptVersion, loadDesignSheetFile, createHttp, createCache, createModelClient, createProfileClient, defaultProfileId, missingProviderEnvVar, withTokenBucketPacing, type ModelClient, type ModelStage, type RunPipelineDeps, type StageModel, parseRetrievalCap } from "@egm/pipeline";
import { loadBiosimilarFixture } from "@egm/pipeline";
import { loadTaxonomy, type Taxonomy } from "@egm/shared";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
// apps/api/src/deps.ts -> repo root taxonomy/taxonomy_v1.json
export const DEFAULT_TAXONOMY_PATH = path.resolve(here, "../../../taxonomy/taxonomy_v1.json");

/** True when the env var required by the DEFAULT provider profile is present. Used as the
 * pre-pipeline 503 gate for requests that don't name a profile explicitly; a request naming a
 * specific (possibly different) profile is checked with `missingProviderEnvVar(process.env,
 * id)` directly in server.ts instead. Name kept for server.ts's existing import. */
export function hasAnthropicKey(): boolean {
  return missingProviderEnvVar(process.env) === null;
}

export { missingProviderEnvVar };

function loadDefaultTaxonomy(): Taxonomy {
  const raw = readFileSync(DEFAULT_TAXONOMY_PATH, "utf8");
  return loadTaxonomy(JSON.parse(raw));
}

/** Builds the deps bag `runPipeline` needs, from environment configuration, for one named
 * provider profile (defaults to `defaultProfileId(process.env)` when omitted). Call only after
 * confirming the profile is available — `createProfileClient` throws (naming the missing
 * variable, or the bad id) if the profile isn't fully configured, so a pipeline run started
 * without credentials fails here rather than deep inside the screen stage; the 503
 * short-circuit in the route handler exists so that failure happens at the API boundary
 * instead of mid-run. */
/** Env var naming the provider profile for one stage, e.g. EGM_PROFILE_SCREEN=claude-haiku. */
const STAGE_PROFILE_ENV: Record<ModelStage, string> = {
  screen: "EGM_PROFILE_SCREEN",
  classify: "EGM_PROFILE_CLASSIFY",
  synthesize: "EGM_PROFILE_SYNTHESIZE",
  research_agenda: "EGM_PROFILE_RESEARCH_AGENDA",
};

/** Builds one paced client per DISTINCT profile id, shared by every stage that names it. Sharing
 * matters: the token bucket lives on the client (see withTokenBucketPacing), so two stages with
 * their own client for the same profile would each pace to the full budget and together exceed
 * it. */
function stageModelFactory(): (profileId: string) => StageModel {
  const built = new Map<string, StageModel>();
  return (profileId: string): StageModel => {
    const cached = built.get(profileId);
    if (cached) return cached;
    const { client, model, model_id, throughput } = createProfileClient(process.env, profileId);
    const base = createModelClient({ anthropic: client, model });
    const paced =
      throughput.tokens_per_minute !== undefined
        ? withTokenBucketPacing(base, { tokensPerMinute: throughput.tokens_per_minute })
        : base;
    const stageModel: StageModel = { client: paced, modelId: model_id, throughput };
    built.set(profileId, stageModel);
    return stageModel;
  };
}

/** Reads the per-stage profile overrides from the environment. A stage naming the run's own
 * profile is left out rather than duplicated — the pipeline falls back to the run's client, and
 * provenance still records the model per stage either way.
 *
 * An override naming an unknown or unconfigured profile is NOT silently ignored:
 * `createProfileClient` throws naming the bad id or the missing key, which surfaces at the API
 * boundary like any other misconfiguration rather than halfway through a run. */
function resolveStageModels(runProfileId: string): Partial<Record<ModelStage, StageModel>> {
  const factory = stageModelFactory();
  const stageModels: Partial<Record<ModelStage, StageModel>> = {};
  for (const [stage, envVar] of Object.entries(STAGE_PROFILE_ENV) as Array<[ModelStage, string]>) {
    const requested = process.env[envVar];
    if (!requested || requested === runProfileId) continue;
    stageModels[stage] = factory(requested);
  }
  return stageModels;
}

export function createRunPipelineDeps(taxonomy: Taxonomy = loadDefaultTaxonomy(), profileId?: string): RunPipelineDeps {
  const id = profileId ?? defaultProfileId(process.env);
  const { client, model, model_id, throughput } = createProfileClient(process.env, id);
  const http = createHttp();
  // EGM_CACHE_DIR overrides the retrieval cache location (default data/cache/, relative to cwd)
  // — set to a path under the Railway volume (e.g. /data/cache) so the cache survives restarts.
  const cache = createCache(process.env.EGM_CACHE_DIR ? { dir: process.env.EGM_CACHE_DIR } : {});
  const baseModelClient = createModelClient({ anthropic: client, model });
  // Pace the model layer itself to the profile's tokens-per-minute budget when it has one
  // (Groq's free tier does; claude/openai/custom don't) — see callStructured.ts's
  // withTokenBucketPacing. Without this, a run bursts every batch a stage's own concurrency
  // allows and only discovers the budget via 429s; with it, 429s become rare rather than routine.
  const modelClient =
    throughput.tokens_per_minute !== undefined
      ? withTokenBucketPacing(baseModelClient, { tokensPerMinute: throughput.tokens_per_minute })
      : baseModelClient;
  const fixture = loadBiosimilarFixture();

  const pubmedConfig = {
    tool: process.env.NCBI_TOOL ?? "egm",
    email: process.env.NCBI_EMAIL ?? "",
    ...(process.env.NCBI_API_KEY ? { apiKey: process.env.NCBI_API_KEY } : {}),
  };

  const stageModels = resolveStageModels(id);
  // EGM_RETRIEVAL_CAP: per-query ceiling on records pulled from each source (EGM-37, ADR-026).
  // Malformed or non-positive keeps the default, like EGM_BATCH_SIZE.
  const retrievalCap = parseRetrievalCap(process.env);

  return {
    http,
    cache,
    retrievalCap,
    modelClient,
    modelId: model_id,
    taxonomy,
    fixture,
    pubmedConfig,
    throughput,
    ...(Object.keys(stageModels).length > 0 ? { stageModels } : {}),
    // classify.v2 + classification sheet by default; EGM_CLASSIFY_PROMPT=v1 keeps the old prompt.
    ...(classifyPromptVersion(process.env) === "v2" ? { designSheet: loadDesignSheetFile(taxonomy) } : {}),
  };
}

export { loadDefaultTaxonomy };
