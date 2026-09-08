// Proves callStructured.ts's error classifier maps Anthropic SDK error classes and the
// provider-neutral ProviderApiError shape (thrown by openaiCompat.ts) to the SAME ErrorClass —
// the whole point of extending classifySdkError in callStructured.ts rather than teaching it a
// second, adapter-specific error type. Never touches the real network — both paths use fakes.
import { describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { createModelClient } from "./client.js";
import type { AnthropicMessagesClient } from "./client.js";
import { callStructured } from "./callStructured.js";
import { screenBatchSchema } from "./schemas.js";
import { createOpenAICompatClient } from "./openaiCompat.js";
import { ProviderApiError } from "./providerError.js";

function throwingAnthropicClient(err: Error): AnthropicMessagesClient {
  return {
    messages: {
      async create() {
        throw err;
      },
    },
  };
}

async function classOf(anthropic: AnthropicMessagesClient): Promise<string | undefined> {
  const client = createModelClient({ anthropic, model: "m" });
  // maxRetries: 0 — these tests assert classification of a single failure, not retry behavior
  // (see callStructured.test.ts's dedicated "retry on transient send failures" suite for that);
  // the fakes here throw the SAME error every call, which would otherwise retry for real time.
  const result = await callStructured({
    client,
    schema: screenBatchSchema(),
    system: "s",
    user: "u",
    maxTokens: 10,
    maxRetries: 0,
  });
  return result.ok ? undefined : result.class;
}

describe("provider-neutral error classification matches the Anthropic SDK classification", () => {
  it("rate_limit: Anthropic.RateLimitError and a 429 from the OpenAI-compatible adapter classify identically", async () => {
    const anthropicErrClass = await classOf(
      throwingAnthropicClient(new Anthropic.RateLimitError(429, undefined, "rate limited", {})),
    );

    const fakeFetch = (async () => new Response("rate limited", { status: 429 })) as typeof fetch;
    const compatClass = await classOf(
      createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeFetch }),
    );

    expect(anthropicErrClass).toBe("rate_limit");
    expect(compatClass).toBe("rate_limit");
    expect(compatClass).toBe(anthropicErrClass);
  });

  it("upstream_5xx: Anthropic.InternalServerError and a 503 from the OpenAI-compatible adapter classify identically", async () => {
    const anthropicErrClass = await classOf(
      throwingAnthropicClient(new Anthropic.InternalServerError(503, undefined, "down", {})),
    );

    const fakeFetch = (async () => new Response("down", { status: 503 })) as typeof fetch;
    const compatClass = await classOf(
      createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeFetch }),
    );

    expect(anthropicErrClass).toBe("upstream_5xx");
    expect(compatClass).toBe("upstream_5xx");
    expect(compatClass).toBe(anthropicErrClass);
  });

  it("timeout: Anthropic.APIConnectionTimeoutError and an aborted OpenAI-compatible request classify identically", async () => {
    const anthropicErrClass = await classOf(
      throwingAnthropicClient(new Anthropic.APIConnectionTimeoutError({ message: "Request timed out." })),
    );

    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }) as typeof fetch;
    const compatClass = await classOf(
      createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeFetch, timeoutMs: 5 }),
    );

    expect(anthropicErrClass).toBe("timeout");
    expect(compatClass).toBe("timeout");
    expect(compatClass).toBe(anthropicErrClass);
  });

  it("a bare ProviderApiError with an explicit class bypasses status-code inference entirely", async () => {
    const cls = await classOf(throwingAnthropicClient(new ProviderApiError("custom failure", { class: "circuit_open" })));
    expect(cls).toBe("circuit_open");
  });
});
