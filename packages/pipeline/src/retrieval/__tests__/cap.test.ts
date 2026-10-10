import { describe, expect, it } from "vitest";
import { DEFAULT_RETRIEVAL_CAP, parseRetrievalCap } from "../cap";

describe("parseRetrievalCap", () => {
  it("defaults to 300", () => {
    expect(DEFAULT_RETRIEVAL_CAP).toBe(300);
    expect(parseRetrievalCap({})).toBe(300);
  });

  it("reads a positive integer from EGM_RETRIEVAL_CAP", () => {
    expect(parseRetrievalCap({ EGM_RETRIEVAL_CAP: "120" })).toBe(120);
  });

  it("keeps the default for a malformed, zero or negative value", () => {
    expect(parseRetrievalCap({ EGM_RETRIEVAL_CAP: "lots" })).toBe(300);
    expect(parseRetrievalCap({ EGM_RETRIEVAL_CAP: "0" })).toBe(300);
    expect(parseRetrievalCap({ EGM_RETRIEVAL_CAP: "-5" })).toBe(300);
  });
});
