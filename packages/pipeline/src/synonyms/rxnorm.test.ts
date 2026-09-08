import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findRxcui, relatedNames } from "./rxnorm";

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../../fixtures/synonyms/${name}`, import.meta.url)), "utf-8");
}

const RXCUI_JSON = fixture("rxnorm-rxcui-ustekinumab.json");
const RELATED_JSON = fixture("rxnorm-related-ustekinumab.json");
const RXCUI_EMPTY_JSON = fixture("rxnorm-rxcui-empty.json");

describe("findRxcui", () => {
  it("resolves a known name to its RXCUI without hitting the real network", async () => {
    const calls: string[] = [];
    const fetchMock = async (url: string) => {
      calls.push(url);
      return new Response(RXCUI_JSON, { status: 200 });
    };

    const rxcui = await findRxcui("ustekinumab", { fetch: fetchMock });

    expect(rxcui).toBe("1658874");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("rxcui.json?name=ustekinumab");
  });

  it("returns null when RxNorm has no rxnormId for the name", async () => {
    const fetchMock = async () => new Response(RXCUI_EMPTY_JSON, { status: 200 });
    const rxcui = await findRxcui("notadrug", { fetch: fetchMock });
    expect(rxcui).toBeNull();
  });

  it("retries on 429 with jittered backoff, then succeeds", async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const fetchMock = async () => {
      attempts += 1;
      if (attempts < 3) {
        return new Response("rate limited", { status: 429 });
      }
      return new Response(RXCUI_JSON, { status: 200 });
    };

    const rxcui = await findRxcui("ustekinumab", {
      fetch: fetchMock,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
    });

    expect(rxcui).toBe("1658874");
    expect(attempts).toBe(3);
    expect(sleeps).toHaveLength(2);
  });

  it("retries on 5xx and eventually throws after exhausting retries", async () => {
    const fetchMock = async () => new Response("boom", { status: 503 });

    await expect(
      findRxcui("ustekinumab", {
        fetch: fetchMock,
        retries: 2,
        sleep: async () => {},
        random: () => 0,
      }),
    ).rejects.toThrow(/responded 503/);
  });
});

describe("relatedNames", () => {
  it("splits brand (BN) and ingredient (IN) concepts", async () => {
    const fetchMock = async (url: string) => {
      expect(url).toContain("rxcui/1658874/related.json");
      expect(url).toContain("tty=BN+IN");
      return new Response(RELATED_JSON, { status: 200 });
    };

    const related = await relatedNames("1658874", { fetch: fetchMock });

    expect(related.brands).toEqual(["Stelara", "Wezlana"]);
    expect(related.ingredients).toEqual(["ustekinumab", "ustekinumab-auub"]);
  });
});
