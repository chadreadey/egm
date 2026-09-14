// OpenAI-compatible provider adapter (ADR-017: thin wrapper, no framework, no provider
// abstraction layer beyond what's needed here). Free hosted keys — Groq (Kimi K2), Google AI
// Studio's OpenAI-compatible endpoint, OpenRouter — speak the OpenAI chat-completions shape,
// not the Anthropic Messages API. createOpenAICompatClient implements the SAME
// `AnthropicMessagesClient` interface client.ts's createModelClient accepts, using plain
// `fetch` (no SDK — there's nothing to wrap; it's one POST). Dropping this in as the injected
// `anthropic` client means callStructured.ts and every pipeline stage run unchanged: they only
// ever see `Anthropic.Message`-shaped responses.
//
// cache_control is an Anthropic-only prompt-caching hint (ADR-018 layer 3); OpenAI-compatible
// endpoints don't understand it, so it is dropped by construction — content is flattened to
// plain strings before the request body is built, never copied through.

import type Anthropic from "@anthropic-ai/sdk";
import { reasoningEffortOf, type AnthropicMessagesClient, type ReasoningEffort } from "./client.js";
import { ProviderApiError } from "./providerError.js";

export interface OpenAICompatClientConfig {
  baseURL: string;
  apiKey: string;
  /** Injectable for tests — tests MUST pass a fake here, never let the real network run. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;

/** Anthropic content can be a plain string or an array of blocks (text blocks — possibly
 * carrying `cache_control` — are the only kind client.ts ever sends). Flattens either shape to
 * plain text for the OpenAI-style request body; any `cache_control` on a block is simply not
 * read, so it never reaches the request. */
function flattenContent(content: string | Array<{ type: string; text?: string }> | null | undefined): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("");
}

interface OpenAIChatCompletionResponse {
  id?: string;
  model?: string;
  choices?: Array<{
    message?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

/** Bare hostname of the endpoint (e.g. "api.openai.com") for user-facing messages — the
 * account that needs credits is identified by where the key was sent, not by profile id. */
function hostOf(baseURL: string): string {
  try {
    return new URL(baseURL).hostname;
  } catch {
    return baseURL;
  }
}

function toAnthropicMessage(json: unknown, requestedModel: string): Anthropic.Message {
  const body = json as OpenAIChatCompletionResponse;
  const choice = body.choices?.[0];
  const text = choice?.message?.content;
  if (typeof text !== "string") {
    throw new ProviderApiError(
      "OpenAI-compatible endpoint response was valid JSON but had no choices[0].message.content string (parse_error)",
      { class: "parse_error" },
    );
  }

  const finishReason = choice?.finish_reason;
  const stop_reason: Anthropic.Message["stop_reason"] = finishReason === "length" ? "max_tokens" : "end_turn";

  return {
    id: body.id ?? `openai-compat_${Date.now()}`,
    type: "message",
    role: "assistant",
    model: body.model ?? requestedModel,
    content: [{ type: "text", text, citations: null }],
    stop_reason,
    stop_sequence: null,
    usage: {
      input_tokens: body.usage?.prompt_tokens ?? 0,
      output_tokens: body.usage?.completion_tokens ?? 0,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
    },
  } as Anthropic.Message;
}

interface RequestShape {
  maxTokensParam: "max_tokens" | "max_completion_tokens";
  sendTemperature: boolean;
  /** An OpenAI reasoning model: hidden reasoning tokens count against the output cap. */
  reasoning: boolean;
  sendEffort: boolean;
}

/** OpenAI counts a reasoning model's hidden thinking against `max_completion_tokens`, while the
 * pipeline stages budget only the visible JSON (reliability rule 1). Without headroom the model
 * spends the whole budget thinking and returns nothing to salvage. Sized by requested effort;
 * "medium" is OpenAI's default when the caller does not ask. */
const REASONING_ALLOWANCE: Record<ReasoningEffort, number> = { minimal: 2048, low: 4096, medium: 8192, high: 16384 };

/** gpt-5 family accepts minimal|low|medium|high; the o-series has no "minimal" tier. */
function effortFor(model: string, effort: ReasoningEffort): ReasoningEffort {
  return effort === "minimal" && /^o\d/i.test(model) ? "low" : effort;
}

/** api.openai.com renamed the output cap to `max_completion_tokens`, and its reasoning models
 * (gpt-5 family, o-series) reject `max_tokens` outright and accept only the default
 * temperature. Every other OpenAI-compatible host (Groq, OpenRouter, custom) still speaks the
 * older shape. Whatever this guesses wrong for an unfamiliar host, `parameterFix` corrects
 * from the provider's own 400 at runtime. */
function initialRequestShape(baseURL: string, model: string): RequestShape {
  const openai = hostOf(baseURL) === "api.openai.com";
  const reasoning = openai && /^(gpt-5|o\d)/i.test(model);
  return { maxTokensParam: openai ? "max_completion_tokens" : "max_tokens", sendTemperature: !reasoning, reasoning, sendEffort: true };
}

/** Reads an OpenAI-style 400 body (`error.param`, or the parameter quoted in `error.message`)
 * and returns the one shape change that would satisfy it, or null when the complaint is not
 * about a parameter this adapter controls (wrong model name, bad key, ...). */
function parameterFix(bodyText: string, shape: RequestShape): Partial<RequestShape> | null {
  let param = "";
  try {
    const parsed = JSON.parse(bodyText) as { error?: { param?: string | null; message?: string } };
    param = parsed.error?.param ?? "";
    if (!param && parsed.error?.message) {
      const quoted = /'(max_tokens|max_completion_tokens|temperature|reasoning_effort)'/.exec(parsed.error.message);
      if (quoted) param = quoted[1]!;
    }
  } catch {
    return null;
  }
  if (param === "max_tokens" && shape.maxTokensParam === "max_tokens") return { maxTokensParam: "max_completion_tokens" };
  if (param === "max_completion_tokens" && shape.maxTokensParam === "max_completion_tokens") return { maxTokensParam: "max_tokens" };
  if (param === "temperature" && shape.sendTemperature) return { sendTemperature: false };
  if (param === "reasoning_effort" && shape.sendEffort) return { sendEffort: false };
  return null;
}

/** Builds an `AnthropicMessagesClient` (see client.ts) backed by an OpenAI-compatible
 * `/chat/completions` endpoint instead of the Anthropic SDK. Pass the result as
 * `createModelClient({ anthropic: createOpenAICompatClient(...), model })` — everything
 * downstream (callStructured, every stage) is unaware of the substitution. */
export function createOpenAICompatClient(config: OpenAICompatClientConfig): AnthropicMessagesClient {
  const doFetch = config.fetch ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const baseURL = config.baseURL.replace(/\/+$/, "");

  return {
    messages: {
      async create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> {
        const systemText = flattenContent(
          params.system as string | Array<{ type: string; text?: string }> | undefined,
        );
        const userText = params.messages
          .map((m) => flattenContent(m.content as string | Array<{ type: string; text?: string }>))
          .join("\n\n");

        // The request shape depends on host and model, and the provider says when it is wrong
        // (a 400 naming the parameter). Start from what is known, apply one adjustment per
        // complaint and retry, so an unfamiliar OpenAI-compatible host still works.
        const shape = initialRequestShape(baseURL, params.model);
        const effort = reasoningEffortOf(params);
        let adjustments = 0;

        for (;;) {
          const requestBody: Record<string, unknown> = {
            model: params.model,
            messages: [
              { role: "system", content: systemText },
              { role: "user", content: userText },
            ],
            [shape.maxTokensParam]: params.max_tokens + (shape.reasoning ? REASONING_ALLOWANCE[effort ?? "medium"] : 0),
          };
          if (shape.sendTemperature && params.temperature !== undefined) {
            requestBody.temperature = params.temperature;
          }
          if (shape.reasoning && shape.sendEffort && effort !== undefined) {
            requestBody.reasoning_effort = effortFor(params.model, effort);
          }

          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), timeoutMs);

          let res: Response;
          try {
            res = await doFetch(`${baseURL}/chat/completions`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                authorization: `Bearer ${config.apiKey}`,
              },
              body: JSON.stringify(requestBody),
              signal: controller.signal,
            });
          } catch (err) {
            if (err instanceof Error && err.name === "AbortError") {
              throw new ProviderApiError(`OpenAI-compatible request to ${baseURL} timed out after ${timeoutMs}ms`, {
                class: "timeout",
              });
            }
            throw err;
          } finally {
            clearTimeout(timer);
          }

          if (!res.ok) {
            const status = res.status;
            const bodyText = await res.text().catch(() => "");
            if (status === 400 && adjustments < 2) {
              const fix = parameterFix(bodyText, shape);
              if (fix !== null) {
                Object.assign(shape, fix);
                adjustments += 1;
                continue;
              }
            }
            // A `Retry-After` header (seconds) is the provider's own wait hint — prefer it over
            // parsing the body text (callStructured.ts's retry loop falls back to a
            // "try again in Xs" match in the message when this is absent, e.g. Groq's free tier).
            const retryAfterHeader = res.headers.get("retry-after");
            const retryAfterSecs = retryAfterHeader !== null ? Number(retryAfterHeader) : NaN;
            const retryAfterMs = Number.isFinite(retryAfterSecs) && retryAfterSecs >= 0 ? retryAfterSecs * 1000 : undefined;
            if (status === 429 && /insufficient_quota|no credits|billing|quota/i.test(bodyText)) {
              // OpenAI reports an empty balance as a 429 too. That is not a rate limit — no amount
              // of waiting fixes it — so it must not be retried (first hosted run: 32 pointless
              // retries before quarantine). Class "config": the account needs credits.
              throw new ProviderApiError(
                `The ${hostOf(baseURL)} account behind this API key has no credits or quota left (429) — add prepaid credits or enable billing on that provider's dashboard, then rerun: ${bodyText}`,
                {
                  status,
                  class: "config",
                },
              );
            }
            if (status === 429) {
              throw new ProviderApiError(`OpenAI-compatible endpoint rate limited the request (429): ${bodyText}`, {
                status,
                class: "rate_limit",
                ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
              });
            }
            if (status === 413) {
              // A batch too large for the provider's per-request (or per-minute) token budget —
              // e.g. Groq's free tier TPM cap. Not transient like a rate limit: retrying the SAME
              // request only fails again. The caller (screen.ts / classify.ts) must shrink the
              // batch and retry the halves instead of quarantining on first sight — see
              // `requestTooLarge` on StructuredFailure in callStructured.ts.
              throw new ProviderApiError(`OpenAI-compatible endpoint rejected the request as too large (413): ${bodyText}`, {
                status,
                class: "request_too_large",
              });
            }
            if (status >= 500) {
              throw new ProviderApiError(`OpenAI-compatible endpoint returned ${status}: ${bodyText}`, {
                status,
                class: "upstream_5xx",
                ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
              });
            }
            // 400/401/403/404 are OUR configuration being rejected (model name, key, endpoint) —
            // name that class so the UI can say so, instead of "unknown".
            throw new ProviderApiError(`OpenAI-compatible endpoint returned ${status}: ${bodyText}`, { status, class: "config" });
          }

          const bodyText = await res.text();
          let json: unknown;
          try {
            json = JSON.parse(bodyText);
          } catch {
            throw new ProviderApiError(
              `OpenAI-compatible endpoint returned a non-JSON body (status ${res.status}): ${bodyText.slice(0, 200)}`,
              { status: res.status, class: "parse_error" },
            );
          }

          return toAnthropicMessage(json, params.model);
        }
      },
    },
  };
}
