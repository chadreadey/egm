// Test-only helpers shared across apps/api's test suite. `@egm/pipeline`'s own fake Anthropic
// client (packages/pipeline/src/llm/testUtils.ts) is deliberately not exported from the
// package's public barrel (packages/pipeline/src/index.ts), so tests outside that package
// re-implement the same tiny, never-touches-the-network shape here rather than deep-importing
// past the package's `exports` map.
import type { ScreenObservations } from "@egm/shared";
import type { AnthropicMessagesClient } from "@egm/pipeline";

/** One screening observation record the screening sheet includes (S-99), with overrides. Mirrors
 * packages/pipeline/src/llm/testUtils.ts `screenObservation`. */
export function screenObservation(id: string, overrides: Partial<ScreenObservations> = {}): { id: string } & ScreenObservations {
  return {
    id,
    record_type: "study",
    human_subjects: "yes",
    drug_role: "intervention",
    evidence_type: "trial_randomized",
    results: "reported",
    ...overrides,
  };
}

export interface CannedResponse {
  text: string;
  stop_reason?: string;
}

/** A fake `AnthropicMessagesClient` that returns queued canned responses (or throws queued
 * errors) in order, one per call to `messages.create`. Never touches the network. */
export function createFakeAnthropicClient(
  queue: Array<CannedResponse | { error: Error }>,
): AnthropicMessagesClient & { calls: unknown[] } {
  const calls: unknown[] = [];
  let index = 0;

  const fake = {
    calls,
    messages: {
      async create(params: unknown) {
        calls.push(params);
        const next = queue[index];
        index++;
        if (next === undefined) {
          throw new Error("createFakeAnthropicClient: queue exhausted");
        }
        if ("error" in next) {
          throw next.error;
        }
        return {
          id: `fake_msg_${index}`,
          type: "message",
          role: "assistant",
          model: "fake-model",
          content: [{ type: "text", text: next.text, citations: null }],
          stop_reason: next.stop_reason ?? "end_turn",
          stop_sequence: null,
          usage: {
            input_tokens: 10,
            output_tokens: 10,
            cache_creation_input_tokens: null,
            cache_read_input_tokens: null,
          },
        };
      },
    },
  };

  return fake as unknown as AnthropicMessagesClient & { calls: unknown[] };
}
