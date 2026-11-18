import { describe, expect, it } from "vitest";
import { DEFAULT_RETRIEVAL_CAP, parseRetrievalCap } from "../cap";

describe("parseRetrievalCap", () => {
  it("defaults to the E-utilities ceiling of 10,000 (ADR-031)", () => {
    expect(DEFAULT_RETRIEVAL_CAP).toBe(10_000);
    expect(parseRetrievalCap({})).toBe(10_000);
  });

  it("reads a positive integer from EGM_RETRIEVAL_CAP", () => {
    expect(parseRetrievalCap({ EGM_RETRIEVAL_CAP: "120" })).toBe(120);
  });

  it("keeps the default for a malformed, zero or negative value", () => {
    expect(parseRetrievalCap({ EGM_RETRIEVAL_CAP: "lots" })).toBe(10_000);
    expect(parseRetrievalCap({ EGM_RETRIEVAL_CAP: "0" })).toBe(10_000);
    expect(parseRetrievalCap({ EGM_RETRIEVAL_CAP: "-5" })).toBe(10_000);
  });
});
