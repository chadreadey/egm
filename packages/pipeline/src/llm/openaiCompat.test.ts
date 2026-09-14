// Tests for the OpenAI-compatible adapter. Never touches the real network — `fetch` is always
// injected as a fake that returns canned Response objects.
import { describe, expect, it } from "vitest";
import { createModelClient } from "./client.js";
import { createOpenAICompatClient } from "./openaiCompat.js";
import { callStructured } from "./callStructured.js";
import { screenBatchSchema } from "./schemas.js";
import { salvageJsonArray } from "./salvage.js";

interface FakeFetchCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fakeFetch(
  responder: (call: FakeFetchCall) => Response,
): { fetch: typeof fetch; calls: FakeFetchCall[] } {
  const calls: FakeFetchCall[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FakeFetchCall = { url: String(input), init: init ?? {} };
    calls.push(call);
    return responder(call);
  }) as typeof fetch;
  return { fetch: fn, calls };
}

describe("createOpenAICompatClient — request shape", () => {
  it("POSTs to {baseURL}/chat/completions with system flattened, no cache_control anywhere, temperature and max_tokens passed", async () => {
    const { fetch: fakeF, calls } = fakeFetch(() =>
      jsonResponse(200, {
        id: "chatcmpl-1",
        model: "moonshotai/kimi-k2-instruct",
        choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }],
        usage: { prompt_tokens: 5, completion_tokens: 3 },
      }),
    );

    const anthropic = createOpenAICompatClient({
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: "fake-key",
      fetch: fakeF,
    });
    const client = createModelClient({ anthropic, model: "moonshotai/kimi-k2-instruct" });

    await client.send({ system: "stable taxonomy block", user: "batch 1", maxTokens: 512, temperature: 0.2 });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(calls[0]!.init.method).toBe("POST");

    const bodyText = String(calls[0]!.init.body);
    expect(bodyText).not.toContain("cache_control");

    const body = JSON.parse(bodyText) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      temperature: number;
      max_tokens: number;
    };
    expect(body.model).toBe("moonshotai/kimi-k2-instruct");
    expect(body.messages).toEqual([
      { role: "system", content: "stable taxonomy block" },
      { role: "user", content: "batch 1" },
    ]);
    expect(body.temperature).toBe(0.2);
    expect(body.max_tokens).toBe(512);

    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer fake-key");
  });

  it("flattens Anthropic-style content block arrays to plain strings and drops cache_control", async () => {
    const { fetch: fakeF, calls } = fakeFetch(() =>
      jsonResponse(200, {
        choices: [{ message: { content: "hi" }, finish_reason: "stop" }],
      }),
    );
    const anthropic = createOpenAICompatClient({
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: "k",
      fetch: fakeF,
    });

    // Directly exercise messages.create with Anthropic-shaped params, as client.ts builds them.
    await anthropic.messages.create({
      model: "m",
      max_tokens: 100,
      temperature: 0,
      system: [{ type: "text", text: "sys text", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "user text" }],
    });

    const body = JSON.parse(String(calls[0]!.init.body)) as { messages: Array<{ content: string }> };
    expect(body.messages[0]!.content).toBe("sys text");
    expect(body.messages[1]!.content).toBe("user text");
  });
});

describe("createOpenAICompatClient — response mapping", () => {
  it("maps finish_reason: length to stop_reason: max_tokens, and callStructured salvages a truncated response", async () => {
    const truncated = '{"decisions":[{"id":"s1","include":true,"reason":"ok"},{"id":"s2","include":fal';
    const { fetch: fakeF } = fakeFetch(() =>
      jsonResponse(200, {
        choices: [{ message: { content: truncated }, finish_reason: "length" }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeF });
    const client = createModelClient({ anthropic, model: "m" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: "sys",
      user: "usr",
      maxTokens: 50,
      salvage: (text) => {
        const items = salvageJsonArray(text, "decisions");
        return items.length === 0 ? null : ({ decisions: items } as never);
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.partial).toBe(true);
      if (result.partial) {
        expect(result.value.decisions).toHaveLength(1);
      }
    }
  });

  it("maps any non-length finish_reason to stop_reason: end_turn", async () => {
    const { fetch: fakeF } = fakeFetch(() =>
      jsonResponse(200, { choices: [{ message: { content: "done" }, finish_reason: "stop" }] }),
    );
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeF });

    const message = await anthropic.messages.create({
      model: "m",
      max_tokens: 10,
      messages: [{ role: "user", content: "u" }],
    });

    expect(message.stop_reason).toBe("end_turn");
  });

  it("passes usage through", async () => {
    const { fetch: fakeF } = fakeFetch(() =>
      jsonResponse(200, {
        choices: [{ message: { content: "x" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 42, completion_tokens: 7 },
      }),
    );
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeF });
    const message = await anthropic.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "u" }] });

    expect(message.usage.input_tokens).toBe(42);
    expect(message.usage.output_tokens).toBe(7);
  });
});

describe("createOpenAICompatClient — error mapping", () => {
  it("maps HTTP 429 to a rate_limit-classified error", async () => {
    const { fetch: fakeF } = fakeFetch(() => new Response("rate limited", { status: 429 }));
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeF });
    const client = createModelClient({ anthropic, model: "m" });

    const result = await callStructured({ client, schema: screenBatchSchema(), system: "s", user: "u", maxTokens: 10, maxRetries: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.class).toBe("rate_limit");
  });

  it("maps HTTP 503 to an upstream_5xx-classified error", async () => {
    const { fetch: fakeF } = fakeFetch(() => new Response("down", { status: 503 }));
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeF });
    const client = createModelClient({ anthropic, model: "m" });

    const result = await callStructured({ client, schema: screenBatchSchema(), system: "s", user: "u", maxTokens: 10, maxRetries: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.class).toBe("upstream_5xx");
  });

  it("maps an aborted (timed-out) request to a timeout-classified error", async () => {
    const fn = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }) as typeof fetch;

    const anthropic = createOpenAICompatClient({
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: "k",
      fetch: fn,
      timeoutMs: 5,
    });
    const client = createModelClient({ anthropic, model: "m" });

    const result = await callStructured({ client, schema: screenBatchSchema(), system: "s", user: "u", maxTokens: 10, maxRetries: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.class).toBe("timeout");
  });

  it("maps a malformed (non-JSON) response body to a parse_error-classified error", async () => {
    const { fetch: fakeF } = fakeFetch(() => new Response("not json{{{", { status: 200 }));
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeF });
    const client = createModelClient({ anthropic, model: "m" });

    const result = await callStructured({ client, schema: screenBatchSchema(), system: "s", user: "u", maxTokens: 10 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.class).toBe("parse_error");
      expect(result.message).toMatch(/200/);
    }
  });

  it("maps HTTP 413 to a config-classified error flagged requestTooLarge, never retried", async () => {
    const { fetch: fakeF, calls } = fakeFetch(() => new Response("request too large", { status: 413 }));
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeF });
    const client = createModelClient({ anthropic, model: "m" });

    const result = await callStructured({ client, schema: screenBatchSchema(), system: "s", user: "u", maxTokens: 10 });
    expect(calls).toHaveLength(1); // 413 is never retried — see callStructured.ts
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.class).toBe("config"); // mapped for MapRun; the specific class survives as...
      expect(result.requestTooLarge).toBe(true); // ...this flag, which screen.ts/classify.ts split on.
    }
  });

  it("propagates a Retry-After header on a 429 as retryAfterMs, honored by callStructured's retry loop", async () => {
    let calls = 0;
    const respondingFetch = (async () => {
      calls += 1;
      if (calls === 1) return new Response("rate limited", { status: 429, headers: { "retry-after": "1" } });
      return jsonResponse(200, {
        choices: [
          {
            message: { content: JSON.stringify({ decisions: [{ id: "s1", include: true, reason: "ok" }] }) },
            finish_reason: "stop",
          },
        ],
      });
    }) as typeof fetch;

    const anthropic = createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: respondingFetch });
    const client = createModelClient({ anthropic, model: "m" });
    const sleeps: number[] = [];

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: "s",
      user: "u",
      maxTokens: 10,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(sleeps).toEqual([1000]);
    expect(result.ok).toBe(true);
  });
});

describe("quota exhaustion is not a rate limit", () => {
  it("maps an insufficient_quota 429 to class config so it is never retried", async () => {
    const { createOpenAICompatClient } = await import("./openaiCompat");
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { message: "You have no credits remaining. Add credits to continue.", type: "insufficient_quota", code: "insufficient_quota" } }), { status: 429 })) as unknown as typeof fetch;
    const client = createOpenAICompatClient({ baseURL: "https://example.test/v1", apiKey: "k", fetch: fetchImpl });
    await expect(client.messages.create({ model: "m", max_tokens: 10, messages: [{ role: "user", content: "hi" }] } as never))
      .rejects.toMatchObject({
        class: "config",
        status: 429,
        // Names the account that needs topping up (by endpoint host) and the fix — the UI
        // shows this message verbatim, so it must not read like a missing env var.
        message: expect.stringMatching(/example\.test account .*no credits.*add prepaid credits or enable billing/),
      });
  });
});


describe("OpenAI parameter compatibility (gpt-5 family, o-series, unfamiliar hosts)", () => {
  const ok = () =>
    jsonResponse(200, { choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  const paramError = (param: string, message: string) =>
    new Response(JSON.stringify({ error: { message, type: "invalid_request_error", param, code: "unsupported_parameter" } }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });

  it("sends max_completion_tokens and no temperature to api.openai.com for a reasoning model", async () => {
    const { fetch: fakeF, calls } = fakeFetch(ok);
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.openai.com/v1", apiKey: "k", fetch: fakeF });
    const client = createModelClient({ anthropic, model: "gpt-5" });
    await client.send({ system: "s", user: "u", maxTokens: 512 });
    expect(calls).toHaveLength(1);
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    // No effort requested, so the cap carries the medium (provider-default) reasoning allowance.
    expect(body.max_completion_tokens).toBe(512 + 8192);
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("temperature");
  });

  it("keeps temperature for a non-reasoning OpenAI model but still uses max_completion_tokens", async () => {
    const { fetch: fakeF, calls } = fakeFetch(ok);
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.openai.com/v1", apiKey: "k", fetch: fakeF });
    const client = createModelClient({ anthropic, model: "gpt-4.1" });
    await client.send({ system: "s", user: "u", maxTokens: 64, temperature: 0 });
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect(body.max_completion_tokens).toBe(64);
    expect(body.temperature).toBe(0);
  });

  it("retries once with max_completion_tokens when an unfamiliar host rejects max_tokens", async () => {
    const { fetch: fakeF, calls } = fakeFetch((call) => {
      const body = JSON.parse(String(call.init.body)) as Record<string, unknown>;
      return "max_tokens" in body
        ? paramError("max_tokens", "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.")
        : ok();
    });
    const anthropic = createOpenAICompatClient({ baseURL: "https://gateway.example/v1", apiKey: "k", fetch: fakeF });
    const client = createModelClient({ anthropic, model: "gpt-5-mini" });
    await client.send({ system: "s", user: "u", maxTokens: 32 });
    expect(calls).toHaveLength(2);
    const second = JSON.parse(String(calls[1]!.init.body)) as Record<string, unknown>;
    expect(second.max_completion_tokens).toBe(32);
    expect(second).not.toHaveProperty("max_tokens");
  });

  it("retries once without temperature when the model only supports the default", async () => {
    const { fetch: fakeF, calls } = fakeFetch((call) => {
      const body = JSON.parse(String(call.init.body)) as Record<string, unknown>;
      return "temperature" in body
        ? paramError("temperature", "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.")
        : ok();
    });
    const anthropic = createOpenAICompatClient({ baseURL: "https://gateway.example/v1", apiKey: "k", fetch: fakeF });
    const client = createModelClient({ anthropic, model: "some-reasoning-model" });
    await client.send({ system: "s", user: "u", maxTokens: 32, temperature: 0 });
    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[1]!.init.body))).not.toHaveProperty("temperature");
  });

  it("does not retry a 400 that is not about a parameter it controls; it stays class config", async () => {
    const { fetch: fakeF, calls } = fakeFetch(
      () =>
        new Response(
          JSON.stringify({ error: { message: "The model `nope` does not exist", type: "invalid_request_error", param: null, code: "model_not_found" } }),
          { status: 400 },
        ),
    );
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.openai.com/v1", apiKey: "k", fetch: fakeF });
    await expect(
      anthropic.messages.create({ model: "nope", max_tokens: 10, messages: [{ role: "user", content: "hi" }] } as never),
    ).rejects.toMatchObject({ class: "config", status: 400 });
    expect(calls).toHaveLength(1);
  });
});

describe("reasoning effort and allowance for OpenAI reasoning models", () => {
  const ok = () => jsonResponse(200, { choices: [{ message: { content: "{}" }, finish_reason: "stop" }] });
  const openaiClient = (fetchImpl: typeof fetch, model: string) =>
    createModelClient({ anthropic: createOpenAICompatClient({ baseURL: "https://api.openai.com/v1", apiKey: "k", fetch: fetchImpl }), model });
  const body = (calls: FakeFetchCall[], i: number) => JSON.parse(String(calls[i]!.init.body)) as Record<string, unknown>;

  it("gpt-5 with effort minimal sends reasoning_effort minimal and a 2048-token allowance on the cap", async () => {
    const { fetch: fakeF, calls } = fakeFetch(ok);
    await openaiClient(fakeF, "gpt-5").send({ system: "s", user: "u", maxTokens: 1512, effort: "minimal" });
    expect(body(calls, 0).reasoning_effort).toBe("minimal");
    expect(body(calls, 0).max_completion_tokens).toBe(1512 + 2048);
  });

  it("the o-series has no minimal tier, so minimal maps to low", async () => {
    const { fetch: fakeF, calls } = fakeFetch(ok);
    await openaiClient(fakeF, "o3").send({ system: "s", user: "u", maxTokens: 100, effort: "minimal" });
    expect(body(calls, 0).reasoning_effort).toBe("low");
  });

  it("without an effort the provider default applies and the allowance covers medium reasoning", async () => {
    const { fetch: fakeF, calls } = fakeFetch(ok);
    await openaiClient(fakeF, "gpt-5").send({ system: "s", user: "u", maxTokens: 1512 });
    expect(body(calls, 0)).not.toHaveProperty("reasoning_effort");
    expect(body(calls, 0).max_completion_tokens).toBe(1512 + 8192);
  });

  it("non-reasoning OpenAI models get neither reasoning_effort nor an allowance", async () => {
    const { fetch: fakeF, calls } = fakeFetch(ok);
    await openaiClient(fakeF, "gpt-4.1").send({ system: "s", user: "u", maxTokens: 1512, effort: "minimal" });
    expect(body(calls, 0)).not.toHaveProperty("reasoning_effort");
    expect(body(calls, 0).max_completion_tokens).toBe(1512);
  });

  it("effort never reaches a non-OpenAI host", async () => {
    const { fetch: fakeF, calls } = fakeFetch(ok);
    const anthropic = createOpenAICompatClient({ baseURL: "https://api.groq.com/openai/v1", apiKey: "k", fetch: fakeF });
    await createModelClient({ anthropic, model: "m" }).send({ system: "s", user: "u", maxTokens: 1512, effort: "minimal" });
    expect(body(calls, 0)).not.toHaveProperty("reasoning_effort");
    expect(body(calls, 0).max_tokens).toBe(1512);
  });

  it("a 400 naming reasoning_effort is retried once without it", async () => {
    const { fetch: fakeF, calls } = fakeFetch((call) => {
      const b = JSON.parse(String(call.init.body)) as Record<string, unknown>;
      return "reasoning_effort" in b
        ? new Response(JSON.stringify({ error: { message: "Unsupported parameter: 'reasoning_effort' is not supported with this model.", type: "invalid_request_error", param: "reasoning_effort", code: "unsupported_parameter" } }), { status: 400 })
        : ok();
    });
    await openaiClient(fakeF, "gpt-5-chat-latest").send({ system: "s", user: "u", maxTokens: 100, effort: "minimal" });
    expect(calls).toHaveLength(2);
    expect(body(calls, 1)).not.toHaveProperty("reasoning_effort");
  });
});
