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
      const params: Anthropic.MessageCreateParamsNonStreaming = {
        model: config.model,
        max_tokens: maxTokens,
        temperature,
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
