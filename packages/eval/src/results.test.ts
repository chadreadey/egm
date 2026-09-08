import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendResult, ResultsFileError } from "./results";
import { scoreRun } from "./score";
import { goldCaseFixture, mapRunFixture, testTaxonomy } from "./__fixtures__/scoring";

const result = scoreRun(mapRunFixture(), goldCaseFixture(), testTaxonomy(), { pipeline_version: "test-pipeline@1" });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "egm-eval-results-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("appendResult", () => {
  it("creates the file and writes one JSON line", () => {
    const path = join(dir, "results.jsonl");
    appendResult(path, result);
    const lines = readFileSync(path, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ case_id: "eval-fixture-case" });
  });

  it("appends, never overwrites — the trend line is the story", () => {
    const path = join(dir, "results.jsonl");
    appendResult(path, result);
    appendResult(path, { ...result, case_id: "second-run" });
    const lines = readFileSync(path, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!).case_id).toBe("eval-fixture-case");
    expect(JSON.parse(lines[1]!).case_id).toBe("second-run");
  });

  it("refuses to append to a file that is not valid JSONL", () => {
    const path = join(dir, "not-jsonl.txt");
    writeFileSync(path, "this is not json\nnor is this\n", "utf8");
    expect(() => appendResult(path, result)).toThrow(ResultsFileError);
    // and it must not have appended anything to the corrupt file.
    expect(readFileSync(path, "utf8")).toBe("this is not json\nnor is this\n");
  });
});
