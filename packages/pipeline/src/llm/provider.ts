// Selects and constructs the injectable model client from environment configuration
// (ADR-017: stays a small selector, not a provider-abstraction layer — the pipeline still has
// one call site, `client.send()`, and one wire format downstream, `Anthropic.Message`).
//
// This module extends the ADR-017 selector into a small registry of NAMED profiles (`groq`, `claude`,
// `openai`, `custom`) rather than one process-wide provider selection. Each profile still
// resolves to one of two kinds — "anthropic" (real @anthropic-ai/sdk client) or
// "openai-compatible" (Groq/Google AI Studio/OpenRouter and friends, via openaiCompat.ts's
// fetch-based adapter) — the wire-format story above is unchanged; only the selection story
// grew from "one env var picks the provider" to "the caller picks a profile id per run".
//
// Why `model_id` is prefixed with the profile id on the compat path: hosted open-weight models
// (e.g. a Groq-served open-weight model) change silently — no dated snapshot, no
// version pin, sometimes no changelog at all. If MapRun.model_id records only the bare model
// string, an eval trend line comparing runs across time can't tell "same model, different
// weights swapped in by the host" from "same model, stable" — the provenance is meaningless.
// Recording `${profile id}/${model}` (e.g. "groq/openai/gpt-oss-120b") at least
// pins which profile served it, so a silent host-side swap is visible as a profile to
// investigate even when the model string itself didn't change.

import Anthropic from "@anthropic-ai/sdk";
import type { AnthropicMessagesClient } from "./client.js";
import { createOpenAICompatClient } from "./openaiCompat.js";

/** Shape of the environment vars this module reads — `process.env` satisfies this structurally,
 * and tests can pass a plain object instead (never real env / real network). */
export interface ProviderEnv {
  EGM_GROQ_MODEL?: string;
  /** Legacy alias for EGM_DEFAULT_PROVIDER: "anthropic" -> "claude", "openai-compatible" ->
   * "custom" (kept so an old .env with only EGM_PROVIDER set still resolves a sensible
   * default profile). */
  EGM_PROVIDER?: string;
  EGM_DEFAULT_PROVIDER?: string;
  GROQ_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  EGM_ANTHROPIC_MODEL?: string;
  EGM_ANTHROPIC_OPUS_MODEL?: string;
  EGM_ANTHROPIC_HAIKU_MODEL?: string;
  OPENAI_API_KEY?: string;
  EGM_OPENAI_MODEL?: string;
  EGM_MODEL?: string;
  EGM_MODEL_BASE_URL?: string;
  EGM_MODEL_API_KEY?: string;
  /** Overrides every profile's default `throughput.batch_size` (see ThroughputHints below). */
  EGM_BATCH_SIZE?: string;
  /** Overrides every profile's default `throughput.concurrency`. */
  EGM_CONCURRENCY?: string;
  /** Set to "1" to list the `groq` profile in `listProfiles`/`createProfileClient` at all.
   * Unset (the default) hides it: Groq's free tier is 8,000 tokens/minute, which stretches a
   * normal-sized run to roughly 15 minutes and was reported as far too slow for real use — see
   * the KIMI_GROQ profile below. The profile itself is untouched and still fully implemented;
   * re-enable it for cost experiments by setting this. */
  EGM_ENABLE_GROQ?: string;
}

/** Per-profile pacing hints a run should use for batched LLM stages (screen.ts / classify.ts /
 * researchAgenda.ts) and, where set, for token-bucket pacing in the model layer
 * (callStructured.ts's `withTokenBucketPacing`). Defaults are tuned per provider's real
 * constraints — Groq's free tier is 8,000 tokens/minute, which a live run showed blows through
 * in one concurrency-4 burst of ~10k-token classify batches (413s, then 429s). `batch_size` and
 * `concurrency` are overridable per-run via `EGM_BATCH_SIZE` / `EGM_CONCURRENCY`; there is no
 * env override for `tokens_per_minute` — that number describes the provider's own limit, not a
 * run preference. */
export interface ThroughputHints {
  batch_size: number;
  concurrency: number;
  tokens_per_minute?: number;
}

export interface ProviderClientResult {
  /** The string to SEND to the provider — pass as `createModelClient({ anthropic: client, model })`. */
  model: string;
  /** Never sent to the provider. */
  client: AnthropicMessagesClient;
  /** For an "anthropic"-kind profile, the bare model string. For an "openai-compatible"-kind
   * profile, `${profileId}/${model}` — see rationale above. This is what callers should store
   * as MapRun.model_id. */
  model_id: string;
  /** This profile's pacing hints (defaults, with any EGM_BATCH_SIZE/EGM_CONCURRENCY override
   * applied) — see ThroughputHints. */
  throughput: ThroughputHints;
}

export type ProfileKind = "anthropic" | "openai-compatible";

interface ProfileDefinition {
  id: string;
  label: string;
  kind: ProfileKind;
  baseURL?: string;
  /** Resolves the model string for this profile from env, applying its own default. */
  resolveModel: (env: ProviderEnv) => string | undefined;
  keyEnvVar: string;
  /** This profile's default pacing (before any EGM_BATCH_SIZE/EGM_CONCURRENCY override). */
  throughput: ThroughputHints;
}

const KIMI_GROQ: ProfileDefinition = {
  id: "groq",
  label: "Groq (open-weight)",
  kind: "openai-compatible",
  baseURL: "https://api.groq.com/openai/v1",
  // Groq rotates its catalogue without notice — Kimi K2 was gone within weeks of launch.
  // Override with EGM_GROQ_MODEL; check https://api.groq.com/openai/v1/models for what is live.
  resolveModel: (env) => env.EGM_GROQ_MODEL || "openai/gpt-oss-120b",
  keyEnvVar: "GROQ_API_KEY",
  // Groq's free tier: 8,000 tokens/minute, which a live run showed stretches to roughly 15
  // minutes end to end — far too slow for real use, hence gated out of the default profile list
  // (see EGM_ENABLE_GROQ). Small batches, no concurrency (a second in-flight batch just draws a
  // 429 the first one would have avoided), and pace to the TPM budget. Re-enable for cost
  // experiments where the slowdown is the point.
  throughput: { batch_size: 4, concurrency: 1, tokens_per_minute: 8000 },
};

/** Screening calls in flight for the Claude profiles. Measured 2026-11-19 against the key's
 * rate-limit headers (10,000 requests/min, 10M input tokens/min): a screening call is ~12 records
 * and ~5k input tokens, so a 1,500-call run fits inside one minute's token budget at this
 * concurrency, and the stage's wall-clock drops from about an hour to minutes on the largest
 * gold-set drugs. 429s are retried with backoff and the provider's retry-after (callStructured.ts).
 * See docs/superpowers/specs/2026-11-19-screening-concurrency-and-deploy-design.md. */
const CLAUDE_CONCURRENCY = 32;

const CLAUDE: ProfileDefinition = {
  id: "claude",
  label: "Claude Sonnet 5",
  kind: "anthropic",
  resolveModel: (env) => env.EGM_ANTHROPIC_MODEL ?? "claude-sonnet-5",
  keyEnvVar: "ANTHROPIC_API_KEY",
  throughput: { batch_size: 12, concurrency: CLAUDE_CONCURRENCY },
};

const CLAUDE_OPUS: ProfileDefinition = {
  id: "claude-opus",
  label: "Claude Opus 5",
  kind: "anthropic",
  resolveModel: (env) => env.EGM_ANTHROPIC_OPUS_MODEL ?? "claude-opus-5",
  keyEnvVar: "ANTHROPIC_API_KEY",
  throughput: { batch_size: 12, concurrency: CLAUDE_CONCURRENCY },
};

/** The cheap seat. Screening is a per-record lookup over thousands of abstracts — the stage
 * where cost actually lives once retrieval is exhaustive — and it returns closed enums rather
 * than prose. Whether Haiku reads those fields as well as Sonnet is an empirical question
 * (ADR-024), which is why nothing routes here by default: set EGM_PROFILE_SCREEN=claude-haiku
 * and compare the runs. */
const CLAUDE_HAIKU: ProfileDefinition = {
  id: "claude-haiku",
  label: "Claude Haiku 4.5",
  kind: "anthropic",
  resolveModel: (env) => env.EGM_ANTHROPIC_HAIKU_MODEL ?? "claude-haiku-4-5",
  keyEnvVar: "ANTHROPIC_API_KEY",
  throughput: { batch_size: 12, concurrency: CLAUDE_CONCURRENCY },
};

const OPENAI: ProfileDefinition = {
  id: "openai",
  label: "OpenAI GPT-5",
  kind: "openai-compatible",
  baseURL: "https://api.openai.com/v1",
  resolveModel: (env) => env.EGM_OPENAI_MODEL ?? "gpt-5",
  keyEnvVar: "OPENAI_API_KEY",
  throughput: { batch_size: 12, concurrency: 4 },
};

const CUSTOM: ProfileDefinition = {
  id: "custom",
  label: "Custom (OpenAI-compatible)",
  kind: "openai-compatible",
  resolveModel: (env) => env.EGM_MODEL,
  keyEnvVar: "EGM_MODEL_API_KEY",
  // Unknown endpoint, unknown limits — conservative middle ground between groq and claude/openai.
  throughput: { batch_size: 6, concurrency: 2 },
};

/** Fixed, well-known profiles. `custom` is filtered out of `listProfiles`/lookup unless
 * `EGM_MODEL_BASE_URL` is set — see `knownProfiles`. */
const ALL_PROFILES: ProfileDefinition[] = [KIMI_GROQ, CLAUDE, CLAUDE_OPUS, CLAUDE_HAIKU, OPENAI, CUSTOM];

/** Profiles considered "known" for this env: `custom` only appears once EGM_MODEL_BASE_URL is
 * configured (it has no identity of its own — base URL, model, key are all generic env vars —
 * until that's set); `groq` only appears once EGM_ENABLE_GROQ=1 is set (see ProviderEnv —
 * hidden by default because its free tier is far too slow for real use). */
function knownProfiles(env: ProviderEnv): ProfileDefinition[] {
  return ALL_PROFILES.filter((p) => {
    if (p.id === "custom") return Boolean(env.EGM_MODEL_BASE_URL);
    if (p.id === "groq") return env.EGM_ENABLE_GROQ === "1";
    return true;
  });
}

function findProfile(env: ProviderEnv, id: string): ProfileDefinition | undefined {
  return knownProfiles(env).find((p) => p.id === id);
}

function baseURLFor(env: ProviderEnv, profile: ProfileDefinition): string | undefined {
  return profile.id === "custom" ? env.EGM_MODEL_BASE_URL : profile.baseURL;
}

function keyFor(env: ProviderEnv, profile: ProfileDefinition): string | undefined {
  return (env as Record<string, string | undefined>)[profile.keyEnvVar];
}

function positiveIntOverride(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

/** Applies EGM_BATCH_SIZE/EGM_CONCURRENCY (if set and a positive number) over the profile's
 * default throughput. Malformed or non-positive overrides are ignored, falling back to the
 * profile default, rather than producing a batch size of 0 or NaN. */
function resolveThroughput(env: ProviderEnv, profile: ProfileDefinition): ThroughputHints {
  const batchOverride = positiveIntOverride(env.EGM_BATCH_SIZE);
  const concurrencyOverride = positiveIntOverride(env.EGM_CONCURRENCY);
  const throughput: ThroughputHints = {
    batch_size: batchOverride ?? profile.throughput.batch_size,
    concurrency: concurrencyOverride ?? profile.throughput.concurrency,
  };
  if (profile.throughput.tokens_per_minute !== undefined) {
    throughput.tokens_per_minute = profile.throughput.tokens_per_minute;
  }
  return throughput;
}

export interface ProfileListEntry {
  id: string;
  label: string;
  model: string | undefined;
  available: boolean;
  /** Present (naming the missing env var) only when `available` is false. Never a key value. */
  missing?: string;
}

/** Lists every profile known for this env — booleans only, NEVER a key value. `custom` is
 * included only when EGM_MODEL_BASE_URL is set (see knownProfiles). */
export function listProfiles(env: ProviderEnv): ProfileListEntry[] {
  return knownProfiles(env).map((profile) => {
    const key = keyFor(env, profile);
    const available = Boolean(key);
    const entry: ProfileListEntry = {
      id: profile.id,
      label: profile.label,
      model: profile.resolveModel(env),
      available,
    };
    if (!available) entry.missing = profile.keyEnvVar;
    return entry;
  });
}

/** Legacy EGM_PROVIDER values mapped to their profile-id equivalents. */
const LEGACY_ALIAS: Record<string, string> = {
  anthropic: "claude",
  "kimi-groq": "groq",
  "openai-compatible": "custom",
};

/** Resolves the default profile id: EGM_DEFAULT_PROVIDER if set and known; else the legacy
 * EGM_PROVIDER alias if set and known; else "claude" (Claude Sonnet 5) — the base model a run
 * gets with no provider configured at all. Groq's free tier proved far too slow for a default
 * (see EGM_ENABLE_GROQ / KIMI_GROQ's throughput comment), and its rate limits, not the prompt
 * contracts, are what ended the 8 September runs. */
export function defaultProfileId(env: ProviderEnv): string {
  const explicit = env.EGM_DEFAULT_PROVIDER;
  if (explicit && findProfile(env, explicit)) return explicit;

  const legacy = env.EGM_PROVIDER;
  if (legacy) {
    const aliased = LEGACY_ALIAS[legacy] ?? legacy;
    if (findProfile(env, aliased)) return aliased;
  }

  return "claude";
}

/** Name of the first env var missing for the given profile id, or null if fully configured.
 * Defaults to the resolved default profile when `id` is omitted. An unknown id reports null
 * here (there's nothing to name as "missing") — createProfileClient throws a dedicated error
 * naming the bad id instead. Used both by createProfileClient (to throw a precise error) and
 * by callers that want to check configuration without constructing a client (e.g. the API's
 * missing-key 503 path — see apps/api/src/deps.ts). */
export function missingProviderEnvVar(env: ProviderEnv, id?: string): string | null {
  const profileId = id ?? defaultProfileId(env);
  const profile = findProfile(env, profileId);
  if (!profile) return null;
  const key = keyFor(env, profile);
  if (!key) return profile.keyEnvVar;
  if (profile.id === "custom" && !env.EGM_MODEL) return "EGM_MODEL";
  return null;
}

/** Constructs the injectable model client for a named profile. Throws (naming the missing env
 * var, or the bad id) if the profile is unknown or not fully configured. */
export function createProfileClient(env: ProviderEnv, id: string): ProviderClientResult {
  const profile = findProfile(env, id);
  if (!profile) {
    const ids = knownProfiles(env)
      .map((p) => p.id)
      .join(", ");
    throw new Error(`Unknown provider profile "${id}" — expected one of: ${ids}.`);
  }

  const key = keyFor(env, profile);
  if (!key) {
    throw new Error(`Provider profile "${profile.id}" requires ${profile.keyEnvVar} to be set.`);
  }

  if (profile.kind === "anthropic") {
    const model = profile.resolveModel(env);
    if (!model) {
      throw new Error(`Provider profile "${profile.id}" has no model configured.`);
    }
    const client: AnthropicMessagesClient = new Anthropic({ apiKey: key });
    return { client, model, model_id: model, throughput: resolveThroughput(env, profile) };
  }

  const baseURL = baseURLFor(env, profile);
  if (!baseURL) {
    throw new Error(`Provider profile "${profile.id}" requires EGM_MODEL_BASE_URL to be set.`);
  }
  const model = profile.resolveModel(env);
  if (!model) {
    throw new Error(`Provider profile "${profile.id}" requires EGM_MODEL to be set.`);
  }

  const client = createOpenAICompatClient({ baseURL, apiKey: key });
  // `model` is what the endpoint expects; `model_id` is the profile-prefixed provenance label.
  // Sending the label to the endpoint is a 404 (model_not_found) — caught by the first live run.
  return { client, model, model_id: `${profile.id}/${model}`, throughput: resolveThroughput(env, profile) };
}

const HOST_LABELS: Record<string, string> = {
  "api.groq.com": "groq",
  "generativelanguage.googleapis.com": "google",
  "openrouter.ai": "openrouter",
};

/** Derives a short provenance label from an OpenAI-compatible base URL's host — a known label
 * for the hosts named in .env.example, else the bare hostname. Retained for callers that want
 * a host-derived label (e.g. logging); createProfileClient itself labels model_id by profile
 * id, not host, per the profile registry above. */
export function providerLabelFor(baseURL: string): string {
  let host: string;
  try {
    host = new URL(baseURL).hostname;
  } catch {
    return baseURL;
  }
  return HOST_LABELS[host] ?? host;
}

export interface CreateProviderClientOptions {
  /** Model to use on the "claude" profile when EGM_ANTHROPIC_MODEL is unset. Unused by every
   * other profile (each has its own built-in default). Kept for compatibility with the
   * pre-profile-registry call signature. */
  defaultAnthropicModel?: string;
}

/** Compatibility wrapper: resolves the default profile (see defaultProfileId) and constructs
 * its client — so existing call sites that selected a single process-wide provider keep
 * working unchanged. New code should prefer `createProfileClient(env, id)` with an explicit,
 * per-run id (see apps/api/src/deps.ts). */
export function createProviderClient(
  env: ProviderEnv,
  opts: CreateProviderClientOptions = {},
): ProviderClientResult {
  const id = defaultProfileId(env);
  const effectiveEnv: ProviderEnv =
    id === "claude" && opts.defaultAnthropicModel && !env.EGM_ANTHROPIC_MODEL
      ? { ...env, EGM_ANTHROPIC_MODEL: opts.defaultAnthropicModel }
      : env;
  return createProfileClient(effectiveEnv, id);
}
