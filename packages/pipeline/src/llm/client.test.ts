import { describe, expect, it } from "vitest";
import { createModelClient } from "./client.js";
import { createFakeAnthropicClient } from "./testUtils.js";
import { reasoningEffortOf, rejectsSamplingParams } from "./client.js";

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

  describe("the Claude generation that removed sampling params", () => {
    // Sending temperature to these models is a 400 on every call — which would quarantine every
    // batch in a run, the exact failure Phase 1 set out to remove.
    it.each(["claude-sonnet-5", "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-sonnet-5-20260115"])(
      "sends no temperature to %s, and turns thinking off so max_tokens is all records",
      async (model) => {
        const fake = createFakeAnthropicClient([{ text: "a" }]);
        const client = createModelClient({ anthropic: fake, model });

        await client.send({ system: "sys", user: "usr", maxTokens: 321, temperature: 0 });

        expect(fake.calls[0]!.temperature).toBeUndefined();
        expect(fake.calls[0]!.thinking).toEqual({ type: "disabled" });
        expect(fake.calls[0]!.max_tokens).toBe(321);
      },
    );

    it.each(["claude-sonnet-4-5-20250929", "claude-haiku-4-5", "claude-sonnet-4-6", "gpt-5", "moonshotai/kimi-k2-instruct"])(
      "keeps deterministic temperature for %s and says nothing about thinking",
      async (model) => {
        const fake = createFakeAnthropicClient([{ text: "a" }]);
        const client = createModelClient({ anthropic: fake, model });

        await client.send({ system: "sys", user: "usr", maxTokens: 100 });

        expect(fake.calls[0]!.temperature).toBe(0);
        expect(fake.calls[0]!.thinking).toBeUndefined();
      },
    );

    it("classifies model ids by prefix, so dated snapshots match the bare id", () => {
      expect(rejectsSamplingParams("claude-sonnet-5")).toBe(true);
      expect(rejectsSamplingParams("claude-fable-5-1")).toBe(true);
      expect(rejectsSamplingParams("claude-sonnet-4-5-20250929")).toBe(false);
      expect(rejectsSamplingParams("gpt-5")).toBe(false);
    });
  });
});
