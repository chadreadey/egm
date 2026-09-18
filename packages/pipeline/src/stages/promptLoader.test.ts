import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadPrompt, loadPromptFile } from "./promptLoader.js";

describe("loadPromptFile", () => {
  it("renders every {{key}} present in vars", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "egm-prompt-"));
    const file = path.join(dir, "t.md");
    writeFileSync(file, "Hello {{name}}, drug is {{drug}}.");

    const { text } = loadPromptFile(file, { name: "Rosalie", drug: "ustekinumab" });

    expect(text).toBe("Hello Rosalie, drug is ustekinumab.");
  });

  it("leaves a placeholder whose key is absent from vars untouched", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "egm-prompt-"));
    const file = path.join(dir, "t.md");
    writeFileSync(file, "Known: {{known}}. Unknown: {{unknown}}.");

    const { text } = loadPromptFile(file, { known: "yes" });

    expect(text).toBe("Known: yes. Unknown: {{unknown}}.");
  });

  it("prompt_hash changes when the prompt file changes, independent of vars", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "egm-prompt-"));
    const fileA = path.join(dir, "a.md");
    const fileB = path.join(dir, "b.md");
    writeFileSync(fileA, "Template version one: {{x}}");
    writeFileSync(fileB, "Template version two: {{x}}");

    const a1 = loadPromptFile(fileA, { x: "1" });
    const a2 = loadPromptFile(fileA, { x: "2" }); // same file, different vars
    const b = loadPromptFile(fileB, { x: "1" }); // different file, same vars

    expect(a1.prompt_hash).toBe(a2.prompt_hash); // vars don't affect the file-identity hash
    expect(a1.prompt_hash).not.toBe(b.prompt_hash); // file content does
  });

  it("prompt_hash is stable across repeated loads of the same file", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "egm-prompt-"));
    const file = path.join(dir, "t.md");
    writeFileSync(file, "Stable template {{x}}");

    expect(loadPromptFile(file, { x: "a" }).prompt_hash).toBe(loadPromptFile(file, { x: "b" }).prompt_hash);
  });
});

describe("loadPrompt", () => {
  it("resolves real prompt files from the repo's prompts/ directory", () => {
    const { text } = loadPrompt("screen.v2.md", { synonyms: "ustekinumab" });
    expect(text).toContain("ustekinumab");
    expect(text).toMatch(/not deciding whether a\s+record belongs/); // observations, not verdicts
  });
});
