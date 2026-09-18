// Test-only helpers: a fake Anthropic client that NEVER calls the real API. Colocated here
// (rather than under fixtures/) because it's TypeScript test infrastructure, not fixture data.
import Anthropic from "@anthropic-ai/sdk";
import type { ScreenObservations } from "@egm/shared";
import type { AnthropicMessagesClient } from "./client.js";

/** One screening observation record that the screening sheet includes (S-99), with overrides —
 * e.g. `{ human_subjects: "no" }` for one it excludes (S-02). */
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
  stop_reason?: Anthropic.Message["stop_reason"];
}

/** A fake `AnthropicMessagesClient` that returns queued canned responses (or throws queued
 * errors) in order, one per call to `messages.create`. Never touches the network. */
export function createFakeAnthropicClient(
  queue: Array<CannedResponse | { error: Error }>,
): AnthropicMessagesClient & { calls: Anthropic.MessageCreateParamsNonStreaming[] } {
  const calls: Anthropic.MessageCreateParamsNonStreaming[] = [];
  let index = 0;

  return {
    calls,
    messages: {
      async create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> {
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
          model: params.model,
          content: [{ type: "text", text: next.text, citations: null }],
          stop_reason: next.stop_reason ?? "end_turn",
          stop_sequence: null,
          usage: {
            input_tokens: 10,
            output_tokens: 10,
            cache_creation_input_tokens: null,
            cache_read_input_tokens: null,
          },
        } as Anthropic.Message;
      },
    },
  };
}
