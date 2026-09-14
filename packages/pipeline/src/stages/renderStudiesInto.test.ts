// Regression test for the prompt audit finding: string replacement expands `$` patterns.
import { describe, expect, it } from "vitest";
import { renderStudiesInto } from "./util.js";

describe("renderStudiesInto", () => {
  it("leaves $-sequences in study text untouched and never echoes the template", () => {
    const template = "PROMPT-HEAD\n## Studies\n\n{{studies}}\n";
    const batch = [{ id: "s1", title: "Budget impact", abstract: "Costs in $'000 fell; see $& and $` for detail. Total $$1,200." }];
    const json = JSON.stringify(batch);
    const rendered = renderStudiesInto(template, json);
    expect(rendered).toBe("PROMPT-HEAD\n## Studies\n\n" + json + "\n");
    expect(rendered).not.toContain("{{studies}}");
    expect(rendered.split("PROMPT-HEAD")).toHaveLength(2);
    expect(JSON.parse(rendered.split("\n\n")[1]!.trim())).toEqual(batch);
  });
});
