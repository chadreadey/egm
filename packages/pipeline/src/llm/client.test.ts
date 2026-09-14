import { describe, expect, it } from "vitest";
import { createModelClient } from "./client.js";
import { createFakeAnthropicClient } from "./testUtils.js";
import { reasoningEffortOf } from "./client.js";

describe("createModelClient", () => {
  it("never touches the real network — uses the injected fake", async () => {
    const fake = createFakeAnthropicClient([{ text: "hello" }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    await client.send({ system: "sys", user: "usr", maxTokens: 100 });

    expect(fake.calls).toHaveLength(1);
  });

  it("marks the system block with ephemeral cache_control so the taxonomy block caches across batched calls", async () => {
    const fake = createFakeAnthropicClient([{ text: "a" }, { text: "b" }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    await client.send({ system: "stable taxonomy block", user: "batch 1", maxTokens: 100 });
    await client.send({ system: "stable taxonomy block", user: "batch 2", maxTokens: 100 });

    for (const call of fake.calls) {
      expect(Array.isArray(call.system)).toBe(true);
      const systemBlocks = call.system as Array<{ cache_control?: { type: string } }>;
      expect(systemBlocks[0]?.cache_control).toEqual({ type: "ephemeral" });
    }
  });

  it("passes the model, max_tokens, and temperature through", async () => {
    const fake = createFakeAnthropicClient([{ text: "a" }]);
    const client = createModelClient({ anthropic: fake, model: "claude-test-1" });

    await client.send({ system: "sys", user: "usr", maxTokens: 321, temperature: 0.5 });

    expect(fake.calls[0]!.model).toBe("claude-test-1");
    expect(fake.calls[0]!.max_tokens).toBe(321);
    expect(fake.calls[0]!.temperature).toBe(0.5);
  });
});

describe("reasoning effort on send params", () => {
  it("rides on a non-enumerable symbol key: readable by an adapter, invisible to JSON and spreads", async () => {
    const fake = createFakeAnthropicClient([{ text: "{}" }]);
    const client = createModelClient({ anthropic: fake, model: "m" });
    await client.send({ system: "s", user: "u", maxTokens: 10, effort: "minimal" });
    const sent = fake.calls[0]!;
    expect(reasoningEffortOf(sent)).toBe("minimal");
    expect(JSON.stringify(sent)).not.toContain("minimal");
    expect(Object.keys(sent)).not.toContain("effort");
    expect(reasoningEffortOf({ ...sent })).toBeUndefined();
  });
});
