import { describe, expect, it } from "vitest";
import { loadBiosimilarFixture, lookupFamily } from "./purpleBook";

describe("loadBiosimilarFixture", () => {
  it("loads the shipped fixture from disk", () => {
    const fixture = loadBiosimilarFixture();
    expect(fixture.entries.length).toBeGreaterThan(0);
    expect(fixture.source).toContain("pharmacist-curated");
  });
});

describe("lookupFamily", () => {
  const fixture = loadBiosimilarFixture();

  it("resolves a base generic to its family", () => {
    const result = lookupFamily(fixture, "ustekinumab");
    expect(result).not.toBeNull();
    expect(result!.base).toBe("ustekinumab");
    expect(result!.brands).toEqual(expect.arrayContaining(["Stelara", "Pyzchiva", "Steqeyma", "Yesintek"]));
    expect(result!.generics).toEqual(
      expect.arrayContaining(["ustekinumab", "ustekinumab-ttwe", "ustekinumab-stba", "ustekinumab-kfca"]),
    );
  });

  it("resolves a brand name to the same family as its base generic", () => {
    const byBrand = lookupFamily(fixture, "Humira");
    const byGeneric = lookupFamily(fixture, "adalimumab");
    expect(byBrand).not.toBeNull();
    expect(byBrand!.base).toBe("adalimumab");
    expect(byBrand!.brands.sort()).toEqual(byGeneric!.brands.sort());
  });

  it("resolves a suffixed generic to the same family as its base", () => {
    const bySuffixed = lookupFamily(fixture, "adalimumab-atto");
    expect(bySuffixed).not.toBeNull();
    expect(bySuffixed!.base).toBe("adalimumab");
    expect(bySuffixed!.brands).toContain("Amjevita");
    expect(bySuffixed!.brands).toContain("Humira");
  });

  it("is case-insensitive", () => {
    const result = lookupFamily(fixture, "STELARA");
    expect(result).not.toBeNull();
    expect(result!.base).toBe("ustekinumab");
  });

  it("returns null for a drug not in the fixture", () => {
    expect(lookupFamily(fixture, "definitely-not-a-real-drug-xyz")).toBeNull();
  });
});
