// Loads a versioned prompt file from `prompts/` and renders its `{{placeholder}}` scheme.
// See docs/01-architecture/agent-pipeline.md "Prompting conventions": prompts live in prompts/
// as versioned files with a changelog header; the prompt hash is stored in run provenance.
//
// `prompt_hash` is computed from the RAW (unrendered) template text, not the rendered text —
// it identifies which VERSION of the prompt file produced a call, independent of the
// batch-specific data substituted into it. (callStructured() computes its own hash from the
// actual system+user text sent for a given call, which is a different, call-specific fact;
// this one answers "which prompt file" rather than "what did we literally send this time.")
// Reuses promptHash() from llm/ rather than reimplementing hashing (do not touch llm/).

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promptHash } from "../llm/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Repo root `prompts/` directory: packages/pipeline/src/stages -> ../../../../prompts. */
export const PROMPTS_DIR = path.resolve(here, "../../../../prompts");

export interface LoadedPrompt {
  /** The template with every `{{key}}` for a key present in `vars` substituted. Any
   * placeholder whose key is absent from `vars` is left as literal text, unrendered. */
  text: string;
  /** sha256 of the raw, unrendered template file content (see module comment). */
  prompt_hash: string;
}

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

function render(raw: string, vars: Readonly<Record<string, string>>): string {
  return raw.replace(PLACEHOLDER, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? (vars[key] as string) : match,
  );
}

/** Loads and renders the prompt file at `filePath`. */
export function loadPromptFile(filePath: string, vars: Readonly<Record<string, string>> = {}): LoadedPrompt {
  const raw = readFileSync(filePath, "utf8");
  return {
    text: render(raw, vars),
    prompt_hash: promptHash(raw, ""),
  };
}

/** Loads and renders a prompt file by name (e.g. "screen.v1.md") from the repo's `prompts/` dir. */
export function loadPrompt(name: string, vars: Readonly<Record<string, string>> = {}): LoadedPrompt {
  return loadPromptFile(path.join(PROMPTS_DIR, name), vars);
}
