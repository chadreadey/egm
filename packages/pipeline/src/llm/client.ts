// Structured-output contract: model client wrapper.
// See docs/01-architecture/agent-pipeline.md "Prompting conventions" and ADR-003.
//
// The client wraps `messages.create` behind a small interface so tests can inject a fake
// that never calls the real API (see reliability.md rule: tests must never call the real API).
// It also carries a stable system prefix with `cache_control: { type: "ephemeral" }` so the
// taxonomy block injected into the system prompt is cached across batched calls in a run.

import Anthropic from "@anthropic-ai/sdk";

/**
 * The minimal slice of the Anthropic SDK client this module needs. Real callers pass a real
 * `Anthropic` instance (which structurally satisfies this); tests pass a fake with the same
 * shape that returns canned `Anthropic.Message` responses (including deliberately truncated
 * ones) or throws SDK error classes.
 */
export interface AnthropicMessagesClient {
  messages: {
    create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
  };
}

export interface ModelClientConfig {
  /** Injectable Anthropic client. Tests MUST pass a fake here — never the real SDK. */
  anthropic?: AnthropicMessagesClient;
  model: string;
  /** Directory for the study-level result cache (see resultCache.ts). Optional — callers that
   * don't need caching (e.g. one-off calls) can omit it. */
  cacheDir?: string;
  apiKey?: string;
}

/** How much hidden reasoning an OpenAI reasoning model (gpt-5 family, o-series) may spend on
 * a call. Anthropic models ignore it (extended thinking is off unless asked for). Carried on
 * the request params under a symbol key, non-enumerable: JSON.stringify drops it, so the real
 * Anthropic SDK never serialises it, and only the OpenAI-compatible adapter reads it. */
export type ReasoningEffort = "minimal" | "low" | "medium" | "high";
export const REASONING_EFFORT = Symbol.for("egm.reasoningEffort");
export function reasoningEffortOf(params: object): ReasoningEffort | undefined {
  return (params as Record<symbol, unknown>)[REASONING_EFFORT] as ReasoningEffort | undefined;
}

/** Claude models that REMOVED the sampling params: `temperature`, `top_p` and `top_k` return a
 * 400 on this generation (Sonnet 5, Opus 5, Opus 4.8/4.7, and the Fable/Mythos families). They
 * also run adaptive thinking by default, and thinking tokens are drawn from the same
 * `max_tokens` the caller budgeted for JSON records — which would truncate a batch that was
 * sized for records alone (see budget.ts). For these three lookup-and-extract stages thinking
 * buys nothing measurable, so it is turned off explicitly rather than left on by default.
 *
 * Matched by prefix on purpose: a dated snapshot (`claude-sonnet-5-20260115`) or a future point
 * release must land on the same behaviour as the bare id. Older models (Sonnet 4.5, Haiku 4.5,
 * Opus/Sonnet 4.6) still accept temperature and do not think unless asked, and keep the
 * deterministic `temperature: 0` this pipeline has always used. */
const SAMPLING_REMOVED = /^claude-(?:opus-5|opus-4-7|opus-4-8|sonnet-5|fable|mythos)/;

export function rejectsSamplingParams(model: string): boolean {
  return SAMPLING_REMOVED.test(model);
}

export interface SendParams {
  /** Stable system prefix (e.g. taxonomy block + task instructions). Cached across calls. */
  system: string;
  user: string;
  temperature?: number;
  maxTokens: number;
  /** Reasoning budget hint for reasoning models. Lookup-style stages (screen, classify) ask
   * for "minimal"; unset leaves the provider default. */
  effort?: ReasoningEffort;
}

export interface ModelClient {
  readonly model: string;
  readonly cacheDir: string | undefined;
  send(params: SendParams): Promise<Anthropic.Message>;
}

export function createModelClient(config: ModelClientConfig): ModelClient {
  const anthropic: AnthropicMessagesClient =
    config.anthropic ?? new Anthropic(config.apiKey !== undefined ? { apiKey: config.apiKey } : {});

  return {
    model: config.model,
    cacheDir: config.cacheDir,
    async send({ system, user, temperature = 0, maxTokens, effort }: SendParams): Promise<Anthropic.Message> {
      const modernClaude = rejectsSamplingParams(config.model);
      const params: Anthropic.MessageCreateParamsNonStreaming = {
        model: config.model,
        max_tokens: maxTokens,
        // Sending either of these to the model that rejects it is a 400 on every call, which
        // would quarantine every batch in the run — see rejectsSamplingParams above.
        ...(modernClaude ? { thinking: { type: "disabled" as const } } : { temperature }),
        system: [
          {
            type: "text",
            text: system,
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [{ role: "user", content: user }],
      };
      if (effort !== undefined) {
        Object.defineProperty(params, REASONING_EFFORT, { value: effort, enumerable: false });
      }
      return anthropic.messages.create(params);
    },
  };
}
