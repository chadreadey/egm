#!/usr/bin/env node
// Source-hygiene gate. Catches damage that typecheck and tests cannot see, because the compiler
// and the test runner are both perfectly happy with it.
//
// Motivating case: a stray NUL byte inside a template literal in stages/synthesize.ts. tsc passed,
// 424 tests passed, and the file still shipped as `Bin 6760 -> 7224 bytes` in the PR diff — git
// classified it as binary, so every change in it was invisible to review, blame, and grep.
//
// Checks, over every tracked text file:
//   1. no NUL or stray control bytes (the binary-file trigger)
//   2. valid UTF-8
//   3. no leftover merge-conflict markers
//   4. LF line endings, and a final newline
//   5. every prompt file named in source exists in prompts/ (a renamed prompt is otherwise a
//      runtime failure in production, not a build failure here)

import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "..");

/** Extensions whose bytes are legitimately not text. Everything else tracked is checked. */
const BINARY_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp", ".pdf",
  ".xlsx", ".docx", ".woff", ".woff2", ".ttf", ".otf", ".zip", ".gz",
]);

const failures = [];
const fail = (file, message) => failures.push(`${file}: ${message}`);

function trackedFiles() {
  return execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 })
    .toString("utf8")
    .split("\0")
    .filter(Boolean);
}

const decoder = new TextDecoder("utf8", { fatal: true });

function checkBytes(file, bytes) {
  // Tab (9), LF (10) and CR (13) are the only control bytes legitimate in source. Anything else —
  // NUL above all — makes git treat the file as binary.
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 9 || (b > 13 && b < 32) || b === 11 || b === 12) {
      const line = bytes.subarray(0, i).toString("utf8").split("\n").length;
      fail(file, `control byte 0x${b.toString(16).padStart(2, "0")} at line ${line} (offset ${i}) — git will treat this file as binary`);
      return false;
    }
  }
  try {
    decoder.decode(bytes);
  } catch {
    fail(file, "not valid UTF-8");
    return false;
  }
  return true;
}

function checkText(file, text) {
  if (text.includes("\r\n")) fail(file, "CRLF line endings — use LF");
  if (text.length > 0 && !text.endsWith("\n")) fail(file, "no newline at end of file");
  const conflict = text.split("\n").findIndex((l) => /^(<{7}|={7}|>{7})(\s|$)/.test(l));
  if (conflict !== -1) fail(file, `merge-conflict marker at line ${conflict + 1}`);
}

/** Every prompt named in a loadPrompt("…") call must exist — renaming one is otherwise a failure
 * that only shows up on a live run (assertRuntimeFiles catches it at boot, not in CI). */
function checkPromptReferences(file, text) {
  for (const m of text.matchAll(/loadPrompt\(\s*"([^"]+\.md)"/g)) {
    const name = m[1];
    if (!existsSync(path.join(repoRoot, "prompts", name))) {
      fail(file, `references prompts/${name}, which does not exist`);
    }
  }
}

for (const file of trackedFiles()) {
  if (BINARY_EXT.has(path.extname(file).toLowerCase())) continue;
  const abs = path.join(repoRoot, file);
  if (!existsSync(abs)) continue; // deleted in the working tree but still tracked
  const bytes = readFileSync(abs);
  if (!checkBytes(file, bytes)) continue;
  const text = bytes.toString("utf8");
  checkText(file, text);
  if (file.endsWith(".ts") || file.endsWith(".tsx")) checkPromptReferences(file, text);
}

if (failures.length > 0) {
  console.error(`Source hygiene: ${failures.length} problem${failures.length === 1 ? "" : "s"}\n`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log("Source hygiene: clean");
