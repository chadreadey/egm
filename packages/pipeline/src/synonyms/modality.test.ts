import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applicableOutcomes, loadTaxonomy, toTaxonomySubject } from "@egm/shared";
import { expandDrug, type DrugSynonyms } from "./expand";
import { resolveSubject } from "./modality";
import { loadBiosimilarFixture } from "./purpleBook";

const taxonomy = loadTaxonomy(
  JSON.parse(readFileSync(fileURLToPath(new URL("../../../../taxonomy/taxonomy_v1.json", import.meta.url)), "utf8")),
);

function syn(base: string, biosimilar_suffixed: string[] = [], brands: string[] = []): DrugSynonyms {
  return { input: base, base, generics: [base, ...biosimilar_suffixed], brands, biosimilar_suffixed };
}

const fixture = loadBiosimilarFixture();

describe("resolveSubject", () => {
  it("calls a drug with FDA-suffixed biosimilars a biosimilar subject, even when its name has a -mab stem", () => {
    const s = resolveSubject(syn("ustekinumab", ["ustekinumab-auub"], ["Stelara", "Wezlana"]));
    expect(s.modality).toBe("biosimilar");
    expect(s.has_substitutable_alternative).toBe(true);
    expect(s.basis).toContain("ustekinumab-auub");
  });

  it("calls a -mab or -cept drug with no biosimilar names a biologic, substitution unknown", () => {
    expect(resolveSubject(syn("risankizumab"))).toMatchObject({ modality: "biologic" });
    expect(resolveSubject(syn("risankizumab")).has_substitutable_alternative).toBeUndefined();
    expect(resolveSubject(syn("abatacept")).modality).toBe("biologic");
  });

  it("does not mistake an originator's own FDA suffix for a biosimilar: one brand is not an alternative", async () => {
    // Since 2017 originators carry a suffix too (risankizumab-rzaa, Skyrizi only).
    const expanded = await expandDrug("risankizumab", { fixture });
    const s = resolveSubject(expanded);
    expect(s.modality).toBe("biologic");
    expect(s.has_substitutable_alternative).toBeUndefined();
    const rows = applicableOutcomes(taxonomy, toTaxonomySubject(s)).map((o) => o.code);
    expect(rows).toContain("IMM");
    expect(rows).not.toContain("SWB");
  });

  it("finds a biosimilar alternative from a second brand even when the fixture omits its suffix", async () => {
    // tocilizumab: Actemra + Tyenne, neither suffixed in the fixture.
    expect(toTaxonomySubject(resolveSubject(await expandDrug("tocilizumab", { fixture })))).toEqual({
      modality: "biosimilar",
      has_substitutable_alternative: true,
    });
  });

  it("never calls a small molecule a biosimilar for having several brands", () => {
    expect(resolveSubject(syn("tamoxifen", [], ["Nolvadex", "Soltamox"])).modality).toBeUndefined();
  });

  it("leaves a drug with no biologic signal unknown, so class-specific rows are suppressed", () => {
    const s = resolveSubject(syn("tamoxifen"));
    expect(s.modality).toBeUndefined();
    expect(s.has_substitutable_alternative).toBeUndefined();
    const rows = applicableOutcomes(taxonomy, toTaxonomySubject(s)).map((o) => o.code);
    expect(rows).not.toContain("IMM");
    expect(rows).not.toContain("SWB");
    expect(rows).toContain("EFF");
  });

  it("resolves the real fixture's ustekinumab family to the M1 subject (no regression for M1)", async () => {
    const expanded = await expandDrug("ustekinumab", { fixture });
    expect(toTaxonomySubject(resolveSubject(expanded))).toEqual({ modality: "biosimilar", has_substitutable_alternative: true });
  });
});
