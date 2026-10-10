import { describe, expect, it } from "vitest";
import { countBucket } from "./deriveBadges";

describe("countBucket (Journal three-step ramp)", () => {
  it.each([[1, "1"], [2, "2-4"], [4, "2-4"], [5, "5+"], [40, "5+"]] as const)("%i → %s", (n, b) => {
    expect(countBucket(n)).toBe(b);
  });
});
