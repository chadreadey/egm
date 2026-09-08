import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
export const fixturesDir = join(here, "..", "..", "..", "fixtures", "retrieval");

export async function readFixture(name: string): Promise<string> {
  return readFile(join(fixturesDir, name), "utf8");
}

export async function readJsonFixture<T>(name: string): Promise<T> {
  return JSON.parse(await readFixture(name)) as T;
}

/** Builds a minimal fetch-like Response for tests. */
export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function textResponse(status: number, body: string, contentType = "text/xml"): Response {
  return new Response(body, {
    status,
    headers: { "content-type": contentType },
  });
}
