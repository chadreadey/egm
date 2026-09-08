#!/usr/bin/env node
// Thin shim: this package's source uses extensionless relative imports (the repo-wide
// convention — see tsconfig.base.json's `moduleResolution: "Bundler"`), which Node's own
// ESM loader (even with `--import tsx/esm`) refuses to resolve. tsx's own CLI applies the
// same bundler-style resolution vite/vitest use, so we exec through it rather than through
// `node --import tsx/esm` directly.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const tsxCli = require.resolve("tsx/cli");
const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

const result = spawnSync(process.execPath, [tsxCli, cliPath, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(result.status ?? 1);
