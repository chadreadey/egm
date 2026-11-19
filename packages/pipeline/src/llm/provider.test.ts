import { describe, expect, it } from "vitest";
import {
  createProfileClient,
  createProviderClient,
  defaultProfileId,
  listProfiles,
  missingProviderEnvVar,
  providerLabelFor,
  type ProviderEnv,
} from "./provider.js";

describe("providerLabelFor", () => {
  it("labels known hosts", () => {
    expect(providerLabelFor("https://api.groq.com/openai/v1")).toBe("groq");
    expect(providerLabelFor("https://generativelanguage.googleapis.com/v1beta/openai")).toBe("google");
    expect(providerLabelFor("https://openrouter.ai/api/v1")).toBe("openrouter");
  });

  it("falls back to the bare hostname for an unknown host", () => {
    expect(providerLabelFor("https://my-custom-host.example.com/v1")).toBe("my-custom-host.example.com");
  });
});

describe("listProfiles", () => {
  it("lists claude, openai (never groq, never custom) when no env is set — all unavailable", () => {
    const profiles = listProfiles({});
    expect(profiles.map((p) => p.id)).toEqual(["claude", "claude-opus", "claude-haiku", "openai"]);
    for (const p of profiles) {
      expect(p.available).toBe(false);
      expect(typeof p.missing).toBe("string");
    }
  });

  it("includes groq only when EGM_ENABLE_GROQ=1 is set (its free tier is far too slow for a default)", () => {
    expect(listProfiles({ GROQ_API_KEY: "k" }).some((p) => p.id === "groq")).toBe(false);
    const withGroq = listProfiles({ GROQ_API_KEY: "k", EGM_ENABLE_GROQ: "1" });
    expect(withGroq.map((p) => p.id)).toEqual(["groq", "claude", "claude-opus", "claude-haiku", "openai"]);
  });

  it("marks a profile available once its key env var is set, without ever including the key value", () => {
    const env: ProviderEnv = { GROQ_API_KEY: "gsk_super_secret_value", EGM_ENABLE_GROQ: "1" };
    const profiles = listProfiles(env);
    const kimi = profiles.find((p) => p.id === "groq");
    expect(kimi?.available).toBe(true);
    expect(kimi?.missing).toBeUndefined();

    // Never leak the key value anywhere in the listing output.
    const serialized = JSON.stringify(profiles);
    expect(serialized).not.toContain("gsk_super_secret_value");
  });

  it("reports each profile's resolved model and default model overrides", () => {
    const profiles = listProfiles({
      EGM_ANTHROPIC_MODEL: "claude-opus-4-1",
      EGM_OPENAI_MODEL: "gpt-4.1",
      EGM_ENABLE_GROQ: "1",
    });
    expect(profiles.find((p) => p.id === "groq")?.model).toBe("openai/gpt-oss-120b");
    expect(profiles.find((p) => p.id === "claude")?.model).toBe("claude-opus-4-1");
    expect(profiles.find((p) => p.id === "openai")?.model).toBe("gpt-4.1");
  });

  it("includes custom only when EGM_MODEL_BASE_URL is set", () => {
    expect(listProfiles({}).some((p) => p.id === "custom")).toBe(false);
    const withCustom = listProfiles({ EGM_MODEL_BASE_URL: "https://openrouter.ai/api/v1", EGM_MODEL: "some/model" });
    const custom = withCustom.find((p) => p.id === "custom");
    expect(custom).toBeDefined();
    expect(custom?.model).toBe("some/model");
    expect(custom?.available).toBe(false); // EGM_MODEL_API_KEY unset
    expect(custom?.missing).toBe("EGM_MODEL_API_KEY");
  });
});

describe("claude-haiku profile", () => {
  it("resolves to Claude Haiku 4.5 on the same key as the other Claude profiles", () => {
    const { model_id } = createProfileClient({ ANTHROPIC_API_KEY: "sk-ant-fake" }, "claude-haiku");
    expect(model_id).toBe("claude-haiku-4-5");
  });

  it("takes an explicit model override", () => {
    const { model_id } = createProfileClient(
      { ANTHROPIC_API_KEY: "sk-ant-fake", EGM_ANTHROPIC_HAIKU_MODEL: "claude-haiku-4-5-20251001" },
      "claude-haiku",
    );
    expect(model_id).toBe("claude-haiku-4-5-20251001");
  });
});

describe("defaultProfileId", () => {
  it("defaults to claude (Sonnet 5) when nothing is set", () => {
    expect(defaultProfileId({})).toBe("claude");
  });

  it("honors EGM_DEFAULT_PROVIDER when it names a known profile", () => {
    expect(defaultProfileId({ EGM_DEFAULT_PROVIDER: "claude" })).toBe("claude");
    expect(defaultProfileId({ EGM_DEFAULT_PROVIDER: "openai" })).toBe("openai");
  });

  it("does not honor EGM_DEFAULT_PROVIDER=groq unless EGM_ENABLE_GROQ=1 is also set", () => {
    expect(defaultProfileId({ EGM_DEFAULT_PROVIDER: "groq" })).toBe("claude");
    expect(defaultProfileId({ EGM_DEFAULT_PROVIDER: "groq", EGM_ENABLE_GROQ: "1" })).toBe("groq");
  });

  it("falls back to claude when EGM_DEFAULT_PROVIDER names an unknown or unavailable-shaped profile", () => {
    expect(defaultProfileId({ EGM_DEFAULT_PROVIDER: "made-up" })).toBe("claude");
    // "custom" is unknown without EGM_MODEL_BASE_URL set.
    expect(defaultProfileId({ EGM_DEFAULT_PROVIDER: "custom" })).toBe("claude");
  });

  it("honors EGM_DEFAULT_PROVIDER=custom once EGM_MODEL_BASE_URL is set", () => {
    expect(defaultProfileId({ EGM_DEFAULT_PROVIDER: "custom", EGM_MODEL_BASE_URL: "https://x" })).toBe("custom");
  });

  it("falls back to the legacy EGM_PROVIDER alias when EGM_DEFAULT_PROVIDER is unset", () => {
    expect(defaultProfileId({ EGM_PROVIDER: "anthropic" })).toBe("claude");
    expect(
      defaultProfileId({ EGM_PROVIDER: "openai-compatible", EGM_MODEL_BASE_URL: "https://x" }),
    ).toBe("custom");
  });

  it("the legacy EGM_PROVIDER=kimi-groq alias also needs EGM_ENABLE_GROQ=1 to resolve", () => {
    expect(defaultProfileId({ EGM_PROVIDER: "kimi-groq" })).toBe("claude");
    expect(defaultProfileId({ EGM_PROVIDER: "kimi-groq", EGM_ENABLE_GROQ: "1" })).toBe("groq");
  });

  it("EGM_DEFAULT_PROVIDER takes priority over the legacy EGM_PROVIDER alias", () => {
    expect(defaultProfileId({ EGM_PROVIDER: "anthropic", EGM_DEFAULT_PROVIDER: "openai" })).toBe("openai");
  });
});

describe("createProfileClient", () => {
  it("kimi-groq: openai-compatible client, model_id prefixed with the profile id (requires EGM_ENABLE_GROQ=1)", () => {
    const { client, model_id } = createProfileClient({ GROQ_API_KEY: "fake", EGM_ENABLE_GROQ: "1" }, "groq");
    expect(model_id).toBe("groq/openai/gpt-oss-120b");
    expect(typeof client.messages.create).toBe("function");
  });

  it("throws for 'groq' when EGM_ENABLE_GROQ is unset (unknown profile in this env)", () => {
    expect(() => createProfileClient({ GROQ_API_KEY: "fake" }, "groq")).toThrow(/groq/);
  });

  it("claude: anthropic client, bare model_id, default model when EGM_ANTHROPIC_MODEL unset", () => {
    const { model_id } = createProfileClient({ ANTHROPIC_API_KEY: "sk-ant-fake" }, "claude");
    expect(model_id).toBe("claude-sonnet-5");
  });

  it("claude: honors EGM_ANTHROPIC_MODEL", () => {
    const { model_id } = createProfileClient(
      { ANTHROPIC_API_KEY: "sk-ant-fake", EGM_ANTHROPIC_MODEL: "claude-opus-4-1" },
      "claude",
    );
    expect(model_id).toBe("claude-opus-4-1");
  });

  it("openai: openai-compatible client, model_id prefixed with the profile id, default model", () => {
    const { model_id } = createProfileClient({ OPENAI_API_KEY: "sk-fake" }, "openai");
    expect(model_id).toBe("openai/gpt-5");
  });

  it("openai: honors EGM_OPENAI_MODEL", () => {
    const { model_id } = createProfileClient({ OPENAI_API_KEY: "sk-fake", EGM_OPENAI_MODEL: "gpt-4.1" }, "openai");
    expect(model_id).toBe("openai/gpt-4.1");
  });

  it("custom: builds from EGM_MODEL_BASE_URL / EGM_MODEL / EGM_MODEL_API_KEY, model_id prefixed with 'custom'", () => {
    const { model_id } = createProfileClient(
      { EGM_MODEL_BASE_URL: "https://openrouter.ai/api/v1", EGM_MODEL: "some/model", EGM_MODEL_API_KEY: "k" },
      "custom",
    );
    expect(model_id).toBe("custom/some/model");
  });

  it("throws naming the missing key env var for each profile", () => {
    expect(() => createProfileClient({ EGM_ENABLE_GROQ: "1" }, "groq")).toThrow(/GROQ_API_KEY/);
    expect(() => createProfileClient({}, "claude")).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => createProfileClient({}, "openai")).toThrow(/OPENAI_API_KEY/);
  });

  it("throws naming unknown profile ids, listing the valid ones known in this env", () => {
    expect(() => createProfileClient({}, "made-up")).toThrow(/made-up/);
    try {
      createProfileClient({}, "made-up");
      expect.unreachable();
    } catch (err) {
      // groq is not "known" without EGM_ENABLE_GROQ=1, so it's not offered as a valid id here.
      expect((err as Error).message).not.toContain("groq");
      expect((err as Error).message).toContain("claude");
      expect((err as Error).message).toContain("openai");
    }
    try {
      createProfileClient({ EGM_ENABLE_GROQ: "1" }, "made-up");
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain("groq");
    }
  });

  it("throws for 'custom' when EGM_MODEL_BASE_URL is unset (unknown profile in this env)", () => {
    expect(() => createProfileClient({}, "custom")).toThrow(/custom/);
  });
});

describe("createProfileClient — throughput", () => {
  it("groq: batch_size 4, concurrency 1, tokens_per_minute 8000", () => {
    const { throughput } = createProfileClient({ GROQ_API_KEY: "fake", EGM_ENABLE_GROQ: "1" }, "groq");
    expect(throughput).toEqual({ batch_size: 4, concurrency: 1, tokens_per_minute: 8000 });
  });

  it("claude: batch_size 12, concurrency 32 (ADR-032), no tokens_per_minute", () => {
    const { throughput } = createProfileClient({ ANTHROPIC_API_KEY: "sk-ant-fake" }, "claude");
    expect(throughput).toEqual({ batch_size: 12, concurrency: 32 });
    expect(throughput.tokens_per_minute).toBeUndefined();
  });

  it("openai: batch_size 12, concurrency 4, no tokens_per_minute", () => {
    const { throughput } = createProfileClient({ OPENAI_API_KEY: "sk-fake" }, "openai");
    expect(throughput).toEqual({ batch_size: 12, concurrency: 4 });
  });

  it("custom: batch_size 6, concurrency 2, no tokens_per_minute", () => {
    const { throughput } = createProfileClient(
      { EGM_MODEL_BASE_URL: "https://openrouter.ai/api/v1", EGM_MODEL: "some/model", EGM_MODEL_API_KEY: "k" },
      "custom",
    );
    expect(throughput).toEqual({ batch_size: 6, concurrency: 2 });
  });

  it("EGM_BATCH_SIZE / EGM_CONCURRENCY override any profile's defaults, tokens_per_minute untouched", () => {
    const { throughput } = createProfileClient(
      { GROQ_API_KEY: "fake", EGM_ENABLE_GROQ: "1", EGM_BATCH_SIZE: "9", EGM_CONCURRENCY: "3" },
      "groq",
    );
    expect(throughput).toEqual({ batch_size: 9, concurrency: 3, tokens_per_minute: 8000 });
  });

  it("ignores a malformed or non-positive EGM_BATCH_SIZE/EGM_CONCURRENCY, keeping the profile default", () => {
    const { throughput } = createProfileClient(
      { ANTHROPIC_API_KEY: "sk-ant-fake", EGM_BATCH_SIZE: "not-a-number", EGM_CONCURRENCY: "-1" },
      "claude",
    );
    expect(throughput).toEqual({ batch_size: 12, concurrency: 32 });
  });
});

describe("missingProviderEnvVar", () => {
  it("names the key env var missing for the default profile (claude) when nothing is set", () => {
    expect(missingProviderEnvVar({})).toBe("ANTHROPIC_API_KEY");
    expect(missingProviderEnvVar({ ANTHROPIC_API_KEY: "k" })).toBeNull();
  });

  it("checks the requested profile id, not just the default", () => {
    expect(missingProviderEnvVar({}, "claude")).toBe("ANTHROPIC_API_KEY");
    expect(missingProviderEnvVar({ ANTHROPIC_API_KEY: "k" }, "claude")).toBeNull();
  });

  it("checks groq only when EGM_ENABLE_GROQ=1 is set; otherwise it's an unknown profile (null)", () => {
    expect(missingProviderEnvVar({}, "groq")).toBeNull();
    expect(missingProviderEnvVar({ EGM_ENABLE_GROQ: "1" }, "groq")).toBe("GROQ_API_KEY");
    expect(missingProviderEnvVar({ EGM_ENABLE_GROQ: "1", GROQ_API_KEY: "k" }, "groq")).toBeNull();
  });

  it("checks custom's three vars in order: key, then base URL awareness, then model", () => {
    const withBaseUrl = { EGM_MODEL_BASE_URL: "https://x" };
    expect(missingProviderEnvVar(withBaseUrl, "custom")).toBe("EGM_MODEL_API_KEY");
    expect(missingProviderEnvVar({ ...withBaseUrl, EGM_MODEL_API_KEY: "k" }, "custom")).toBe("EGM_MODEL");
    expect(missingProviderEnvVar({ ...withBaseUrl, EGM_MODEL_API_KEY: "k", EGM_MODEL: "m" }, "custom")).toBeNull();
  });

  it("returns null for an unknown profile id (nothing to name as missing)", () => {
    expect(missingProviderEnvVar({}, "made-up")).toBeNull();
  });
});

describe("createProviderClient (compatibility wrapper)", () => {
  it("defaults to claude when nothing is set", () => {
    expect(() => createProviderClient({})).toThrow(/ANTHROPIC_API_KEY/);
    const { model_id } = createProviderClient({ ANTHROPIC_API_KEY: "sk-ant-fake" });
    expect(model_id).toBe("claude-sonnet-5");
  });

  it("resolves the legacy EGM_PROVIDER=anthropic alias to the claude profile", () => {
    const { model_id } = createProviderClient({ EGM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-ant-fake" });
    expect(model_id).toBe("claude-sonnet-5");
  });

  it("applies defaultAnthropicModel only on the claude profile when EGM_ANTHROPIC_MODEL is unset", () => {
    const { model_id } = createProviderClient(
      { EGM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-ant-fake" },
      { defaultAnthropicModel: "claude-default" },
    );
    expect(model_id).toBe("claude-default");
  });

  it("resolves the legacy EGM_PROVIDER=openai-compatible alias to the custom profile", () => {
    const { model_id } = createProviderClient({
      EGM_PROVIDER: "openai-compatible",
      EGM_MODEL_BASE_URL: "https://api.groq.com/openai/v1",
      EGM_MODEL: "openai/gpt-oss-120b",
      EGM_MODEL_API_KEY: "fake-key",
    });
    expect(model_id).toBe("custom/openai/gpt-oss-120b");
  });
});
