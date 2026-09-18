// End-to-end: screenStudies (packages/pipeline/src/stages/screen.ts) run against the
// OpenAI-compatible adapter with a canned `fetch`, compared against the same fixture run
// through the fake Anthropic client (testUtils.ts). Placed under llm/ (rather than stages/,
// which is out of scope for this change) because it exercises openaiCompat.ts end to end —
// stages/screen.ts itself is imported, not modified. Never touches the real network.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Study, Taxonomy } from "@egm/shared";
import { createModelClient } from "./client.js";
import { createFakeAnthropicClient } from "./testUtils.js";
import { createOpenAICompatClient } from "./openaiCompat.js";
import { screenStudies } from "../stages/screen.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, "../../fixtures/stages");
const taxonomyV1: Taxonomy = JSON.parse(
  readFileSync(path.resolve(here, "../../../../taxonomy/taxonomy_v1.json"), "utf8"),
);

const studies20: Study[] = JSON.parse(readFileSync(path.join(fixturesDir, "screen-20-studies.json"), "utf8"));
const observations20 = JSON.parse(readFileSync(path.join(fixturesDir, "screen-20-observations.json"), "utf8"));

describe("screenStudies against the OpenAI-compatible adapter", () => {
  it("produces the same result as the fake Anthropic client, given equivalent canned responses", async () => {
    const anthropicFake = createFakeAnthropicClient([{ text: JSON.stringify(observations20) }]);
    const anthropicModelClient = createModelClient({ anthropic: anthropicFake, model: "test-model" });

    const anthropicResult = await screenStudies({
      studies: studies20,
      synonyms: ["ustekinumab", "Stelara"],
      taxonomy: taxonomyV1,
      client: anthropicModelClient,
      batchSize: 20,
      concurrency: 1,
    });

    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          id: "chatcmpl-fake",
          model: "moonshotai/kimi-k2-instruct",
          choices: [{ message: { content: JSON.stringify(observations20) }, finish_reason: "stop" }],
          usage: { prompt_tokens: 100, completion_tokens: 200 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch;

    const compatAnthropicShaped = createOpenAICompatClient({
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: "fake-key",
      fetch: fakeFetch,
    });
    const compatModelClient = createModelClient({ anthropic: compatAnthropicShaped, model: "moonshotai/kimi-k2-instruct" });

    const compatResult = await screenStudies({
      studies: studies20,
      synonyms: ["ustekinumab", "Stelara"],
      taxonomy: taxonomyV1,
      client: compatModelClient,
      batchSize: 20,
      concurrency: 1,
    });

    expect(compatResult.studies).toEqual(anthropicResult.studies);
    expect(compatResult.quarantined).toEqual(anthropicResult.quarantined);
    expect(compatResult.quarantined).toHaveLength(0);

    const included = compatResult.studies.filter((s) => s.screen?.include === true);
    const excluded = compatResult.studies.filter((s) => s.screen?.include === false);
    expect(included).toHaveLength(15);
    expect(excluded).toHaveLength(5);
  });
});
