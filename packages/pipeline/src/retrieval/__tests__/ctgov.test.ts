import { describe, expect, it, vi } from "vitest";
import { createHttp } from "../http";
import { retrieveCtgov } from "../ctgov";
import { readFixture } from "./testUtils";

/** Mirrors BRIEF_SUMMARY_MAX_CHARS in ctgov.ts. Deliberately duplicated rather than exported:
 * the constant is an internal budget decision, and a test that reads it from the module under
 * test cannot notice a change to it. */
const BRIEF_SUMMARY_MAX_CHARS = 1500;

/** Pulls one `Label: value` line out of a composed abstract. Registry abstracts are line-oriented
 * by construction (see composeAbstract), so the tests assert on fields rather than on one long
 * string, and a field the composer omitted is undefined here rather than "". */
function line(abstract: string | undefined, label: string): string | undefined {
  const match = abstract?.split("\n").find((l) => l.startsWith(`${label}: `));
  return match?.slice(label.length + 2);
}

async function retrieveFixture(name: string) {
  const fixture = await readFixture(name);
  const fetchMock = vi.fn(async (url: string) => {
    expect(url).toContain("/api/v2/studies");
    expect(url).toContain("query.term=");
    return new Response(fixture, { status: 200 });
  });
  const http = createHttp({ fetch: fetchMock });
  return { fetchMock, result: await retrieveCtgov("ustekinumab AND psoriatic arthritis", { http }) };
}

describe("clinicaltrials.gov retrieval", () => {
  it("parses the v2 studies fixture into normalized Study records", async () => {
    const { result } = await retrieveFixture("ctgov-ustekinumab.json");

    expect(result.hit_count).toBe(2);
    expect(result.studies).toHaveLength(2);

    const [t1, t2] = result.studies;
    expect(t1).toMatchObject({
      nct_id: "NCT05000001",
      title: "Ustekinumab in Pediatric Psoriatic Arthritis (Open-Label Extension)",
      year: 2023,
      source: "clinicaltrials.gov",
      source_tier: "trials_registry",
      url: "https://clinicaltrials.gov/study/NCT05000001",
      needs_review: false,
    });
    expect(t2).toMatchObject({
      nct_id: "NCT05000002",
      title: "A Study of Ustekinumab Biosimilar ABP 654 in Adults With Psoriatic Arthritis",
      year: 2020,
    });
  });

  // The defect this composition exists to fix: the abstract used to be the recruitment status and
  // nothing else, so the screening stage answered `drug_role` and `evidence_type` from the title.
  it("composes the abstract from description, conditions, interventions and design, not just status", async () => {
    const { result } = await retrieveFixture("ctgov-ustekinumab.json");
    const full = result.studies[0]?.abstract;

    expect(full).toBe(
      [
        "Study type: INTERVENTIONAL",
        "Phase: PHASE3",
        "Allocation: RANDOMIZED",
        "Intervention model: PARALLEL",
        "Masking: NONE",
        "Enrollment: 214 (ESTIMATED)",
        "Conditions: Juvenile Psoriatic Arthritis; Plaque Psoriasis",
        "Interventions: BIOLOGICAL: Ustekinumab; BIOLOGICAL: Adalimumab; OTHER: Standard of care follow-up",
        "Recruitment status: RECRUITING",
        "Brief summary: This study evaluates the long-term efficacy and safety of ustekinumab in children" +
          " and adolescents aged 6 to 17 years with active juvenile psoriatic arthritis who completed the" +
          " double-blind randomized period. Participants are re-randomized to continue ustekinumab or to" +
          " switch to adalimumab, and are followed for 52 weeks for ACR Pedi 30 response, drug persistence" +
          " and treatment discontinuation.",
      ].join("\n"),
    );
  });

  // `evidence_type` has to separate trial_randomized from trial_nonrandomized, and `drug_role` has
  // to see that a second biologic is present as a comparator. Both facts must be readable as text.
  it("surfaces the allocation and the named interventions the screening contract reads", async () => {
    const { result } = await retrieveFixture("ctgov-ustekinumab.json");
    const full = result.studies[0]?.abstract;

    expect(line(full, "Allocation")).toBe("RANDOMIZED");
    expect(line(full, "Interventions")).toContain("BIOLOGICAL: Ustekinumab");
    expect(line(full, "Interventions")).toContain("BIOLOGICAL: Adalimumab");
    expect(line(full, "Recruitment status")).toBe("RECRUITING");
  });

  // A registry record carrying only a status is the case that used to be indistinguishable from a
  // rich one. It stays exactly as terse as the record is — nothing is invented to fill the gap.
  it("renders a sparse record as status alone, with no empty labels", async () => {
    const { result } = await retrieveFixture("ctgov-ustekinumab.json");
    const sparse = result.studies[1]?.abstract;

    expect(sparse).toBe("Recruitment status: COMPLETED");
    expect(sparse).not.toMatch(/undefined/);
    expect(sparse?.split("\n")).toHaveLength(1);
  });

  it("caps an over-long brief summary and marks the cut", async () => {
    const { result } = await retrieveFixture("ctgov-sparse-and-long.json");
    const long = result.studies.find((s) => s.nct_id === "NCT05000003")?.abstract;
    const summary = line(long, "Brief summary");

    expect(summary).toBeDefined();
    expect(summary!.endsWith(" [truncated]")).toBe(true);
    expect(summary!.length).toBeLessThanOrEqual(BRIEF_SUMMARY_MAX_CHARS + " [truncated]".length);
    // The cut lands at a word boundary near the cap, not a fifth of the way back from it.
    expect(summary!.length).toBeGreaterThan(BRIEF_SUMMARY_MAX_CHARS * 0.9);
    // Text past the cap is gone; the fixture's last sentence is the marker for that.
    expect(long).not.toContain("immunogenicity at week 52");
    // Capping the prose must not cost the structured design fields — they are composed first.
    expect(line(long, "Allocation")).toBe("NON_RANDOMIZED");
    expect(line(long, "Intervention model")).toBe("SINGLE_GROUP");
    expect(line(long, "Phase")).toBe("PHASE2; PHASE3");
    expect(line(long, "Enrollment")).toBe("96 (ACTUAL)");
  });

  it("omits absent, blank and unnamed fields instead of rendering empty labels", async () => {
    const { result } = await retrieveFixture("ctgov-sparse-and-long.json");
    const empties = result.studies.find((s) => s.nct_id === "NCT05000004")?.abstract;

    // An empty conditions array, a whitespace-only summary, a masking object with no masking, an
    // enrollment with no count, and an intervention with a type but no molecule all disappear.
    expect(empties).toBe(["Interventions: Ustekinumab", "Recruitment status: NOT_YET_RECRUITING"].join("\n"));
    expect(empties).not.toMatch(/undefined/);
    expect(empties).not.toMatch(/^\w[\w ]*:\s*$/m);
  });

  it("leaves abstract absent — not an empty string — for a record with no readable content", async () => {
    const { result } = await retrieveFixture("ctgov-sparse-and-long.json");
    const bare = result.studies.find((s) => s.nct_id === "NCT05000005");

    expect(bare).toBeDefined();
    expect(bare).not.toHaveProperty("abstract");
    expect(bare).not.toHaveProperty("year");
  });

  // The composition reads four protocolSection modules. A `fields` mask on the request would have
  // to list all four, and omitting one fails silently — the request succeeds and every record
  // reverts to a status line. Guard the absence of a mask rather than the modules.
  it("requests studies without a fields mask, so every composed module is present", async () => {
    const { fetchMock } = await retrieveFixture("ctgov-ustekinumab.json");
    const url = fetchMock.mock.calls[0]?.[0] as string;

    expect(url).not.toContain("fields=");
    expect(url).toContain("format=json");
    expect(url).toContain("pageSize=");
  });
});
