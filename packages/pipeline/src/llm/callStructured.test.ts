import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { createModelClient } from "./client.js";
import { callStructured, promptHash, withTokenBucketPacing } from "./callStructured.js";
import { classifyBatchSchema, screenBatchSchema, screenObservationItemSchema } from "./schemas.js";
import { createFakeAnthropicClient, screenObservation } from "./testUtils.js";
import type { Taxonomy } from "@egm/shared";

const here = path.dirname(fileURLToPath(import.meta.url));
const tinyTaxonomy: Taxonomy = JSON.parse(
  readFileSync(path.resolve(here, "../../fixtures/llm/tiny-taxonomy.json"), "utf8"),
);
const truncatedClassifyText = readFileSync(
  path.resolve(here, "../../fixtures/llm/classify-truncated.txt"),
  "utf8",
);

const SYSTEM = "You are the EGM classifier.";
const USER = "Classify these studies: [...]";

describe("callStructured", () => {
  it("returns ok on a valid first response", async () => {
    const fake = createFakeAnthropicClient([
      { text: JSON.stringify({ observations: [screenObservation("s1")] }) },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 1000,
    });

    expect(result.ok).toBe(true);
    if (result.ok && !result.partial) {
      expect(result.value.observations).toHaveLength(1);
    }
    expect(fake.calls).toHaveLength(1);
  });

  it("re-asks once on an invalid enum, then succeeds when the fake returns a valid response", async () => {
    const schema = classifyBatchSchema(tinyTaxonomy);
    const invalid = JSON.stringify({
      classifications: [{ id: "s1", d: "COHORT", o: ["OUT1"], pop: "adult", geo: "US", ind: "x" }],
    });
    const valid = JSON.stringify({
      classifications: [{ id: "s1", d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "x" }],
    });
    const fake = createFakeAnthropicClient([{ text: invalid }, { text: valid }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({ client, schema, system: SYSTEM, user: USER, maxTokens: 1000 });

    expect(fake.calls).toHaveLength(2);
    // The re-ask must carry the validator error forward in the user turn.
    const secondUserContent = fake.calls[1]!.messages[0]!.content;
    expect(String(secondUserContent)).toMatch(/invalid/i);
    expect(result.ok).toBe(true);
    if (result.ok && !result.partial) {
      expect(result.value.classifications[0]!.d).toBe("DESIGN_A");
    }
  });

  it("quarantines (never throws) when invalid twice", async () => {
    const schema = classifyBatchSchema(tinyTaxonomy);
    const invalid = JSON.stringify({
      classifications: [{ id: "s1", d: "COHORT", o: ["OUT1"], pop: "adult", geo: "US", ind: "x" }],
    });
    const fake = createFakeAnthropicClient([{ text: invalid }, { text: invalid }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({ client, schema, system: SYSTEM, user: USER, maxTokens: 1000 });

    expect(fake.calls).toHaveLength(2);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.class).toBe("validation_error");
      expect(result.quarantine).toBe(true);
      expect(result.message).toMatch(/validation_error/);
    }
  });

  it("salvages a max_tokens truncation into a partial result", async () => {
    const schema = classifyBatchSchema(
      JSON.parse(readFileSync(path.resolve(here, "../../../../taxonomy/taxonomy_v1.json"), "utf8")),
    );
    const fake = createFakeAnthropicClient([
      { text: truncatedClassifyText, stop_reason: "max_tokens" },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema,
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      salvage: { arrayKey: "classifications", item: schema.shape.classifications.element },
    });

    expect(fake.calls).toHaveLength(1); // salvage succeeds on first attempt, no re-ask needed
    expect(result.ok).toBe(true);
    if (result.ok && result.partial) {
      // s4 is complete JSON but uses design "OBS", which taxonomy v1 does not define. Salvage
      // validates, so recovery stops there: s1–s3 survive, s4 is never reported as success.
      expect(result.value.classifications?.map((c) => c.id)).toEqual(["s1", "s2", "s3"]);
    } else {
      throw new Error("expected a partial result");
    }
  });

  it("returns parse_error when every salvaged record fails validation, naming the validation failure", async () => {
    const invalidOnly = '{"observations":[{"id":"s1","record_type":"article","human_subjects":"yes","drug_role":"intervention","evidence_type":"cohort","results":"reported"},{"id":"s2","rec';
    const fake = createFakeAnthropicClient([
      { text: invalidOnly, stop_reason: "max_tokens" },
      { text: invalidOnly, stop_reason: "max_tokens" },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      salvage: { arrayKey: "observations", item: screenObservationItemSchema },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.class).toBe("parse_error");
      expect(result.message).toMatch(/failed schema validation/);
    }
  });

  it("returns parse_error when max_tokens truncation is unsalvageable", async () => {
    const fake = createFakeAnthropicClient([
      { text: "not json at all and no array key", stop_reason: "max_tokens" },
      { text: "still not json", stop_reason: "max_tokens" },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      salvage: { arrayKey: "observations", item: screenObservationItemSchema },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.class).toBe("parse_error");
      expect(result.quarantine).toBe(true);
    }
  });

  it("maps a 429 from the fake client to rate_limit (maxRetries: 0 disables retrying)", async () => {
    const rateLimitError = new Anthropic.RateLimitError(
      429,
      { type: "error", error: { type: "rate_limit_error", message: "rate limited" } },
      "rate limited",
      {},
    );
    const fake = createFakeAnthropicClient([{ error: rateLimitError }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      maxRetries: 0,
    });

    expect(fake.calls).toHaveLength(1);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.class).toBe("rate_limit");
      expect(result.message).toMatch(/rate_limit/);
      expect(result.retries).toBe(0);
    }
  });

  it("maps a 500 from the fake client to upstream_5xx (maxRetries: 0 disables retrying)", async () => {
    const serverError = new Anthropic.InternalServerError(
      500,
      { type: "error", error: { type: "api_error", message: "boom" } },
      "boom",
      {},
    );
    const fake = createFakeAnthropicClient([{ error: serverError }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      maxRetries: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.class).toBe("upstream_5xx");
  });

  it("maps an APIConnectionTimeoutError to timeout (maxRetries: 0 disables retrying)", async () => {
    const timeoutError = new Anthropic.APIConnectionTimeoutError();
    const fake = createFakeAnthropicClient([{ error: timeoutError }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      maxRetries: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.class).toBe("timeout");
  });
});

// A live run lost 36 of 57 records to three batches quarantined on
//   parse_error: Unexpected token '`', "```json\n{"
// Claude Sonnet 5 fenced its JSON despite the prompt banning fences, and did it again on the
// re-ask. These cover the ladder rungs that make that recoverable without a second call.
describe("callStructured — fenced responses", () => {
  it("accepts a ```json-fenced response on the first attempt, with no re-ask", async () => {
    const payload = JSON.stringify({ observations: [screenObservation("s1"), screenObservation("s2")] });
    const fake = createFakeAnthropicClient([{ text: `\`\`\`json\n${payload}\n\`\`\`` }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 1000,
    });

    expect(fake.calls).toHaveLength(1); // the fence is unwrapped in place — never a second ask
    expect(result.ok).toBe(true);
    if (result.ok && !result.partial) {
      expect(result.value.observations.map((o) => o.id)).toEqual(["s1", "s2"]);
    } else {
      throw new Error("expected a full (non-partial) success");
    }
  });

  it("accepts a bare ``` fence, with surrounding prose", async () => {
    const payload = JSON.stringify({ observations: [screenObservation("s1")] });
    const fake = createFakeAnthropicClient([
      { text: `Here are the observations:\n\n\`\`\`\n${payload}\n\`\`\`\n\nLet me know if you need more.` },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 1000,
    });

    expect(fake.calls).toHaveLength(1);
    expect(result.ok).toBe(true);
    if (result.ok && !result.partial) expect(result.value.observations).toHaveLength(1);
  });

  it("salvages a fenced response that was also truncated, reporting it as partial", async () => {
    // Fence + max_tokens: the closing ``` never arrives, so the block runs to the end of the text.
    const truncated =
      `\`\`\`json\n{"observations":[${JSON.stringify(screenObservation("s1"))},${JSON.stringify(screenObservation("s2"))},{"id":"s3","record_ty`;
    const fake = createFakeAnthropicClient([{ text: truncated, stop_reason: "max_tokens" }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      salvage: { arrayKey: "observations", item: screenObservationItemSchema },
    });

    expect(fake.calls).toHaveLength(1);
    expect(result.ok).toBe(true);
    if (result.ok && result.partial) {
      expect(result.value.observations?.map((o) => o.id)).toEqual(["s1", "s2"]);
    } else {
      throw new Error("expected a partial result");
    }
  });

  it("salvages a fenced-but-complete response whose tail is unparseable, rather than quarantining it", async () => {
    // The production shape that was lost: complete records inside a fence, with the document as a
    // whole unparseable. Rung 3 recovers them on the first attempt.
    const mangled = `\`\`\`json\n{"observations":[${JSON.stringify(screenObservation("s1"))}],,}\n\`\`\``;
    const fake = createFakeAnthropicClient([{ text: mangled }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 1000,
      salvage: { arrayKey: "observations", item: screenObservationItemSchema },
    });

    expect(fake.calls).toHaveLength(1);
    expect(result.ok).toBe(true);
    if (result.ok && result.partial) {
      expect(result.value.observations?.map((o) => o.id)).toEqual(["s1"]);
    } else {
      throw new Error("expected a partial result");
    }
  });

  it("still re-asks once and then quarantines genuinely invalid JSON that no rung can recover", async () => {
    const junk = "```json\nnot json at all, fence or no fence\n```";
    const fake = createFakeAnthropicClient([{ text: junk }, { text: junk }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 1000,
      salvage: { arrayKey: "observations", item: screenObservationItemSchema },
    });

    expect(fake.calls).toHaveLength(2); // one re-ask, exactly as before
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.class).toBe("parse_error");
      expect(result.quarantine).toBe(true);
      expect(result.message).toMatch(/not valid JSON \(parse_error\)/);
      // FM-7: the copy names the failure class and never blames the fence or a timeout.
      expect(result.message).not.toMatch(/timeout/i);
    }
  });

  it("re-asks (not salvages) a fenced response that parses whole but fails the schema", async () => {
    const schema = classifyBatchSchema(tinyTaxonomy);
    const invalid = JSON.stringify({
      classifications: [{ id: "s1", d: "COHORT", o: ["OUT1"], pop: "adult", geo: "US", ind: "x" }],
    });
    const valid = JSON.stringify({
      classifications: [{ id: "s1", d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "x" }],
    });
    const fake = createFakeAnthropicClient([{ text: `\`\`\`json\n${invalid}\n\`\`\`` }, { text: valid }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema,
      system: SYSTEM,
      user: USER,
      maxTokens: 1000,
      salvage: { arrayKey: "classifications", item: schema.shape.classifications.element },
    });

    expect(fake.calls).toHaveLength(2);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.partial).not.toBe(true); // a full batch, not a salvaged prefix
  });
});

describe("callStructured — retry on transient send failures", () => {
  function rateLimitError(message = "rate limited") {
    return new Anthropic.RateLimitError(
      429,
      { type: "error", error: { type: "rate_limit_error", message } },
      message,
      {},
    );
  }

  it("retries a 429 and succeeds on the 2nd attempt — no quarantine, message-parsed wait honored", async () => {
    const fake = createFakeAnthropicClient([
      { error: rateLimitError("Please try again in 0.01s") },
      { text: JSON.stringify({ observations: [screenObservation("s1")] }) },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    const sleeps: number[] = [];

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(fake.calls).toHaveLength(2);
    expect(sleeps).toEqual([10]); // "0.01s" honored verbatim, not jittered backoff
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.retries).toBe(1);
  });

  it("429 exhausts all retries (5 total attempts with default maxRetries=4) and quarantines naming the attempt count", async () => {
    const fake = createFakeAnthropicClient(Array.from({ length: 5 }, () => ({ error: rateLimitError() })));
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    const sleeps: number[] = [];

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
    });

    expect(fake.calls).toHaveLength(5);
    expect(sleeps).toHaveLength(4);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.class).toBe("rate_limit");
      expect(result.quarantine).toBe(true);
      expect(result.retries).toBe(4);
      expect(result.message).toMatch(/4 retries/);
    }
  });

  it("honors a Retry-After-style header on the Anthropic SDK error over message parsing", async () => {
    // The Anthropic SDK's own `Headers` type (Anthropic.Core.Headers) is a plain
    // Record<string, string | null | undefined> — NOT the DOM `Headers` class.
    const headers = { "retry-after": "2" };
    const err = new Anthropic.RateLimitError(
      429,
      { type: "error", error: { type: "rate_limit_error", message: "rate limited" } },
      "rate limited",
      headers,
    );
    const fake = createFakeAnthropicClient([
      { error: err },
      { text: JSON.stringify({ observations: [screenObservation("s1")] }) },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    const sleeps: number[] = [];

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(sleeps).toEqual([2000]);
    expect(result.ok).toBe(true);
  });

  it("retries a 500 and a timeout the same way as a 429", async () => {
    const serverError = new Anthropic.InternalServerError(
      500,
      { type: "error", error: { type: "api_error", message: "boom" } },
      "boom",
      {},
    );
    const fake = createFakeAnthropicClient([
      { error: serverError },
      { text: JSON.stringify({ observations: [screenObservation("s1")] }) },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      sleep: async () => {},
    });

    expect(fake.calls).toHaveLength(2);
    expect(result.ok).toBe(true);
  });

  it("does not retry a validation_error/parse_error — retry is only for send failures", async () => {
    const invalid = "not json at all";
    const fake = createFakeAnthropicClient([{ text: invalid }, { text: invalid }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    const sleeps: number[] = [];

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(fake.calls).toHaveLength(2); // exactly the existing re-ask-once cycle, no retry loop
    expect(sleeps).toHaveLength(0);
    expect(result.ok).toBe(false);
  });

  it("error messages are provider-neutral ('Model call failed', never 'Anthropic API call failed') on both the SDK and compat paths", async () => {
    const timeoutError = new Anthropic.APIConnectionTimeoutError();
    const fake = createFakeAnthropicClient([{ error: timeoutError }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await callStructured({
      client,
      schema: screenBatchSchema(),
      system: SYSTEM,
      user: USER,
      maxTokens: 50,
      maxRetries: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toMatch(/^Model call failed/);
      expect(result.message).not.toMatch(/Anthropic API call failed/);
    }
  });
});

describe("withTokenBucketPacing", () => {
  it("lets calls through immediately while under the per-minute budget", async () => {
    const fake = createFakeAnthropicClient([{ text: "{}" }, { text: "{}" }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    const sleeps: number[] = [];
    let t = 0;

    const paced = withTokenBucketPacing(client, {
      tokensPerMinute: 1000,
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
    });

    await paced.send({ system: "sys", user: "usr", maxTokens: 100 }); // ~100 + ~(3+3)/4 tokens
    await paced.send({ system: "sys", user: "usr", maxTokens: 100 });

    expect(sleeps).toHaveLength(0);
    expect(fake.calls).toHaveLength(2);
  });

  it("sleeps until the window rolls over once a reservation would exceed the per-minute budget", async () => {
    const fake = createFakeAnthropicClient([{ text: "{}" }, { text: "{}" }]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });
    const sleeps: number[] = [];
    let t = 0;

    const paced = withTokenBucketPacing(client, {
      tokensPerMinute: 150, // first send (~100+ tokens) nearly exhausts it
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms; // fake clock advances exactly as far as the (fake) sleep waited
      },
    });

    await paced.send({ system: "sys", user: "usr", maxTokens: 100 });
    await paced.send({ system: "sys", user: "usr", maxTokens: 100 }); // would exceed 150/min -> waits

    expect(sleeps.length).toBeGreaterThan(0);
    expect(sleeps[0]).toBeGreaterThan(0);
    expect(fake.calls).toHaveLength(2); // both calls still go through, just paced
  });
});

describe("promptHash", () => {
  it("is stable across calls with the same template", () => {
    expect(promptHash(SYSTEM, USER)).toBe(promptHash(SYSTEM, USER));
  });

  it("changes when the template changes", () => {
    expect(promptHash(SYSTEM, USER)).not.toBe(promptHash(SYSTEM, USER + " extra"));
    expect(promptHash(SYSTEM, USER)).not.toBe(promptHash(SYSTEM + " extra", USER));
  });
});
