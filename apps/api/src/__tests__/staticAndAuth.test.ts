// Static web-app serving (SPA fallback) and optional whole-app basic auth — the two pieces
// server.ts adds for Railway single-instance hosting (docs/03-engineering/deployment.md).
// Builds a tiny fixture "dist" dir per test rather than depending on a real `apps/web/dist`
// build; never touches the network or a real pipeline.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../server.js";
import { createStore } from "../db.js";

describe("static web serving", () => {
  let dir: string;
  let webDist: string;
  let app: FastifyInstance | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-static-test-"));
    webDist = join(dir, "dist");
    await mkdir(webDist, { recursive: true });
    await writeFile(join(webDist, "index.html"), "<!doctype html><title>EGM</title>");
    await writeFile(join(webDist, "app.js"), "console.log('hi')");
  });

  afterEach(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("serves a known static file from the dist fixture", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist });

    const res = await app.inject({ method: "GET", url: "/app.js" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("console.log('hi')");
  });

  it("falls back to index.html for a non-/api GET that doesn't match a file (SPA routing)", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist });

    const res = await app.inject({ method: "GET", url: "/runs/abc123" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("<title>EGM</title>");
  });

  it("still returns JSON 404 (not index.html) for an unmatched /api/* route", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist });

    const res = await app.inject({ method: "GET", url: "/api/does-not-exist" });
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toContain("application/json");
  });

  it("/health and /api/* routes still win over static serving", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, hasAnthropicKey: () => true });

    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ ok: true });

    const providers = await app.inject({ method: "GET", url: "/api/providers" });
    expect(providers.statusCode).toBe(200);
  });

  it("skips static registration entirely when the dist dir doesn't exist", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist: join(dir, "no-such-dist") });

    const res = await app.inject({ method: "GET", url: "/anything" });
    // No SPA fallback registered: falls through to Fastify's default JSON 404, not index.html.
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("<title>EGM</title>");
  });
});

describe("optional basic auth", () => {
  let dir: string;
  let app: FastifyInstance | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-auth-test-"));
  });

  afterEach(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("is off by default: no credentials required", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store });

    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
  });

  it("when configured, requires basic auth on non-/health routes and rejects bad credentials", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, basicAuthUser: "chad", basicAuthPass: "s3cret", hasAnthropicKey: () => true });

    const noAuth = await app.inject({ method: "GET", url: "/api/providers" });
    expect(noAuth.statusCode).toBe(401);

    const badAuth = await app.inject({
      method: "GET",
      url: "/api/providers",
      headers: { authorization: `Basic ${Buffer.from("chad:wrong").toString("base64")}` },
    });
    expect(badAuth.statusCode).toBe(401);

    const goodAuth = await app.inject({
      method: "GET",
      url: "/api/providers",
      headers: { authorization: `Basic ${Buffer.from("chad:s3cret").toString("base64")}` },
    });
    expect(goodAuth.statusCode).toBe(200);
  });

  it("/health stays open even when basic auth is configured", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, basicAuthUser: "chad", basicAuthPass: "s3cret" });

    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
  });
});

describe("basic auth does not corrupt large static assets (double-handler regression)", () => {
  it("serves a 300 KiB asset byte-exact behind basic auth, twice", async () => {
    const { mkdtemp, writeFile, mkdir, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { createHash } = await import("node:crypto");
    const dir = await mkdtemp(join(tmpdir(), "egm-dist-"));
    try {
      await mkdir(join(dir, "assets"));
      // Deterministic pseudo-random content well past the 64 KiB stream chunk boundary.
      let seed = 42; const buf = Buffer.alloc(300 * 1024);
      for (let i = 0; i < buf.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; buf[i] = 32 + (seed % 90); }
      await writeFile(join(dir, "assets", "big.js"), buf);
      await writeFile(join(dir, "index.html"), "<!doctype html><script src=/assets/big.js></script>");
      const app = await buildApp({
        store: createStore(join(dir, "egm.db")), runPipelineFn: async () => { throw new Error("unused"); },
        hasAnthropicKey: () => true, webDist: dir, basicAuthUser: "test", basicAuthPass: "test",
      });
      const auth = "Basic " + Buffer.from("test:test").toString("base64");
      const want = createHash("md5").update(buf).digest("hex");
      for (let n = 0; n < 2; n++) {
        const res = await app.inject({ method: "GET", url: "/assets/big.js", headers: { authorization: auth } });
        expect(res.statusCode).toBe(200);
        expect(res.rawPayload.length).toBe(buf.length);
        expect(createHash("md5").update(res.rawPayload).digest("hex")).toBe(want);
      }
      await app.close();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
