// Static web-app serving (SPA fallback) and optional whole-app password auth — the two pieces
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

/** Logs in through the real form endpoint and returns the `Cookie` header value a browser
 * would send back — so every "with a session" assertion below goes through POST /login. */
async function loginCookie(app: FastifyInstance, password: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/login",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: `password=${encodeURIComponent(password)}`,
  });
  expect(res.statusCode).toBe(303);
  const cookie = res.cookies.find((c) => c.name === "egm_session");
  if (!cookie) throw new Error("login did not set egm_session");
  return `egm_session=${cookie.value}`;
}

describe("workbench password auth (login page + session cookie)", () => {
  let dir: string;
  let webDist: string;
  let app: FastifyInstance | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-auth-test-"));
    webDist = join(dir, "dist");
    await mkdir(webDist, { recursive: true });
    await writeFile(join(webDist, "index.html"), "<!doctype html><title>EGM</title>");
    await writeFile(join(webDist, "app.js"), "console.log('hi')");
  });

  afterEach(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("is off by default: no session required and no /login route", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, hasAnthropicKey: () => true });

    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/providers" })).statusCode).toBe(200);
    const home = await app.inject({ method: "GET", url: "/" });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain("<title>EGM</title>");
    expect((await app.inject({ method: "POST", url: "/login" })).statusCode).toBe(404);
  });

  it("serves the login page (200, no-store) for workbench pages without a session — never the app", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthPass: "s3cret" });

    for (const url of ["/workbench", "/workbench/runs/abc123", "/workbench?x=1"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(200);
      expect(res.headers["content-type"], url).toContain("text/html");
      expect(res.headers["cache-control"], url).toContain("no-store");
      expect(res.headers["www-authenticate"], url).toBeUndefined();
      expect(res.body, url).toContain('action="/login"');
      expect(res.body, url).toContain('name="password"');
      expect(res.body, url).toContain("Evidence Gap Mapper");
      expect(res.body, url).not.toContain("<title>EGM</title>");
      expect(res.body, url).not.toContain("console.log");
    }

    // The public demo itself, its assets, and other SPA routes never need a session.
    for (const url of ["/", "/runs/abc123"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.body, url).toContain("<title>EGM</title>");
    }
    expect((await app.inject({ method: "GET", url: "/app.js" })).body).toBe("console.log('hi')");
  });

  it("returns JSON 401 (no WWW-Authenticate challenge, so no browser popup) for the run listing without a session", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthPass: "s3cret", hasAnthropicKey: () => true });

    const res = await app.inject({ method: "GET", url: "/api/runs" });
    expect(res.statusCode).toBe(401);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["www-authenticate"]).toBeUndefined();
    expect(res.json()).toEqual({ error: { message: "unauthorized" } });

    // The public parts of the API stay open.
    expect((await app.inject({ method: "GET", url: "/api/providers" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/session" })).json()).toEqual({ workbench: false, login: true });
  });

  it("POST /login with the wrong password re-renders the login page with an inline error (401) and no cookie", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthPass: "s3cret" });

    const res = await app.inject({
      method: "POST",
      url: "/login",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "password=wrong",
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["www-authenticate"]).toBeUndefined();
    expect(res.body).toContain('action="/login"');
    expect(res.body).toContain('role="alert"');
    expect(res.body).toMatch(/password/i);
    expect(res.cookies).toEqual([]);
    // An empty submission is a wrong password too, not a crash.
    const empty = await app.inject({
      method: "POST",
      url: "/login",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "",
    });
    expect(empty.statusCode).toBe(401);
  });

  it("POST /login with the right password sets an HttpOnly Secure SameSite=Lax 30-day cookie and 303s to /workbench", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthPass: "s3cret" });

    const res = await app.inject({
      method: "POST",
      url: "/login",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "password=s3cret",
    });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/workbench");
    expect(res.headers["cache-control"]).toContain("no-store");
    const cookie = res.cookies.find((c) => c.name === "egm_session");
    expect(cookie).toBeDefined();
    expect(cookie!.value).toMatch(/^[0-9a-f]{64}$/);
    expect(cookie!.value).not.toContain("s3cret");
    expect(cookie!.httpOnly).toBe(true);
    expect(cookie!.secure).toBe(true);
    expect(cookie!.sameSite).toBe("Lax");
    expect(cookie!.path).toBe("/");
    expect(cookie!.maxAge).toBe(60 * 60 * 24 * 30);
  });

  it("the session cookie grants access to the workbench, static files, and the run listing", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthPass: "s3cret", hasAnthropicKey: () => true });
    const cookie = await loginCookie(app, "s3cret");

    const home = await app.inject({ method: "GET", url: "/workbench", headers: { cookie } });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain("<title>EGM</title>");

    const spa = await app.inject({ method: "GET", url: "/workbench/runs/abc123", headers: { cookie } });
    expect(spa.body).toContain("<title>EGM</title>");

    const asset = await app.inject({ method: "GET", url: "/app.js", headers: { cookie } });
    expect(asset.statusCode).toBe(200);
    expect(asset.body).toBe("console.log('hi')");

    const api = await app.inject({ method: "GET", url: "/api/runs", headers: { cookie } });
    expect(api.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/session", headers: { cookie } })).json()).toEqual({ workbench: true, login: true });
  });

  it("a tampered cookie, or one issued under a different password, does not grant access", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthPass: "s3cret", hasAnthropicKey: () => true });
    const cookie = await loginCookie(app, "s3cret");

    const tampered = cookie.slice(0, -1) + (cookie.endsWith("0") ? "1" : "0");
    expect((await app.inject({ method: "GET", url: "/api/runs", headers: { cookie: tampered } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/runs", headers: { cookie: "egm_session=" } })).statusCode).toBe(401);

    // Rotating the password (a new process with a new EGM_BASIC_AUTH_PASS) invalidates every
    // session issued under the old one — the token is derived from the password.
    const rotated = buildApp({ store: createStore(join(dir, "egm2.db")), webDist, basicAuthPass: "changed", hasAnthropicKey: () => true });
    try {
      expect((await rotated.inject({ method: "GET", url: "/api/runs", headers: { cookie } })).statusCode).toBe(401);
      const home = await rotated.inject({ method: "GET", url: "/workbench", headers: { cookie } });
      expect(home.body).toContain('action="/login"');
    } finally {
      await rotated.close();
    }
  });

  it("/logout clears the cookie and redirects to /, after which the app is gated again", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthPass: "s3cret" });
    const cookie = await loginCookie(app, "s3cret");

    const res = await app.inject({ method: "GET", url: "/logout", headers: { cookie } });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/");
    const cleared = res.cookies.find((c) => c.name === "egm_session");
    expect(cleared).toBeDefined();
    expect(cleared!.value).toBe("");
    expect(cleared!.maxAge).toBe(0);
    expect(cleared!.path).toBe("/");
  });

  it("/health stays open even when auth is configured", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthPass: "s3cret" });

    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it("still accepts a valid Basic Authorization header (curl/scripted clients) when a user is configured", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthUser: "chad", basicAuthPass: "s3cret", hasAnthropicKey: () => true });

    const badAuth = await app.inject({
      method: "GET",
      url: "/api/runs",
      headers: { authorization: `Basic ${Buffer.from("chad:wrong").toString("base64")}` },
    });
    expect(badAuth.statusCode).toBe(401);
    expect(badAuth.headers["www-authenticate"]).toBeUndefined();

    const goodAuth = await app.inject({
      method: "GET",
      url: "/api/runs",
      headers: { authorization: `Basic ${Buffer.from("chad:s3cret").toString("base64")}` },
    });
    expect(goodAuth.statusCode).toBe(200);

    // Password only (no EGM_BASIC_AUTH_USER): the login page still works, the header path is off.
    const passOnly = buildApp({ store: createStore(join(dir, "egm2.db")), webDist, basicAuthPass: "s3cret", hasAnthropicKey: () => true });
    try {
      const header = await passOnly.inject({
        method: "GET",
        url: "/api/runs",
        headers: { authorization: `Basic ${Buffer.from("chad:s3cret").toString("base64")}` },
      });
      expect(header.statusCode).toBe(401);
      await loginCookie(passOnly, "s3cret");
    } finally {
      await passOnly.close();
    }
  });

  it("limits login attempts per IP: after 10 attempts in 15 minutes the next one is a 429, even with the right password", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, webDist, basicAuthPass: "s3cret" });

    const attempt = (password: string, remoteAddress: string) =>
      app!.inject({
        method: "POST",
        url: "/login",
        remoteAddress,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: `password=${password}`,
      });

    for (let i = 0; i < 10; i++) expect((await attempt("wrong", "10.0.0.1")).statusCode).toBe(401);
    const blocked = await attempt("s3cret", "10.0.0.1");
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers["content-type"]).toContain("text/html");
    expect(blocked.body).toContain('role="alert"');
    expect(blocked.cookies).toEqual([]);

    // Another IP is unaffected.
    expect((await attempt("s3cret", "10.0.0.2")).statusCode).toBe(303);
  });
});

describe("auth does not corrupt large static assets (double-handler regression)", () => {
  it("serves a 300 KiB asset byte-exact behind a session cookie, twice", async () => {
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
      const cookie = await loginCookie(app, "test");
      const want = createHash("md5").update(buf).digest("hex");
      for (let n = 0; n < 2; n++) {
        const res = await app.inject({ method: "GET", url: "/assets/big.js", headers: { cookie } });
        expect(res.statusCode).toBe(200);
        expect(res.rawPayload.length).toBe(buf.length);
        expect(createHash("md5").update(res.rawPayload).digest("hex")).toBe(want);
      }
      await app.close();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
