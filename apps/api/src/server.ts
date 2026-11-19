// HTTP API (EGM-3, EGM-12). Routes per docs/03-engineering/api-contracts.md, adjusted for
// ADR-013/ADR-016 (a run covers all indications; input is subjects[] + optional context /
// analyst_note / drug_roles (ADR-027) — the doc's older `{drug, indication, context}` body predates those ADRs; POST
// /api/runs accepts `drug` as sugar for `subjects:[drug]` for backward-compatible callers).
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { SCOPED_DRUG_ROLES, type MapRunInput } from "@egm/shared";
import { runPipeline, type PipelineEvent, type RunPipelineDeps } from "@egm/pipeline";
import { createStore, type Store } from "./db.js";
import { createQueue, type RunPipelineFn } from "./queue.js";
import { DEFAULT_DESIGN_SHEET_PATH, PROMPTS_DIR } from "@egm/pipeline";
import { createRunPipelineDeps, DEFAULT_TAXONOMY_PATH, hasAnthropicKey as hasAnthropicKeyDefault } from "./deps.js";
import { renderLoginPage } from "./loginPage.js";
import { defaultProfileId, listProfiles, missingProviderEnvVar, type ProviderEnv } from "@egm/pipeline";

const CONTEXT_MAX = 200;

// apps/api/src -> apps/api (the api package root); EGM_WEB_DIST is resolved relative to it.
const API_PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Constant-time string compare that also works for unequal lengths (crypto.timingSafeEqual
 * throws on those) — used for password / session-token checks so failures don't leak length
 * via timing. */
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // Still do a same-cost compare against a same-length buffer to avoid a fast reject.
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

// --- Password login (replaces the browser's basic-auth dialog) ---------------------------------
const SESSION_COOKIE = "egm_session";
const SESSION_MAX_AGE_S = 60 * 60 * 24 * 30;
/** Login attempts (right or wrong) allowed per IP per window before POST /login answers 429. */
const LOGIN_ATTEMPTS_MAX = 10;
const LOGIN_ATTEMPTS_WINDOW_MS = 15 * 60_000;

// --- Public demo vs developer workbench ---------------------------------------------------------
// Visitors without workbench access can open the featured example runs and the runs their own
// browser started (tracked in a signed cookie); listing runs and opening any other run needs
// access. See docs/03-engineering/security-privacy.md.
const OWNED_RUNS_COOKIE = "egm_runs";
const OWNED_RUNS_MAX = 10;
const OWNED_RUNS_MAX_AGE_S = 60 * 60 * 24 * 7;
const DAY_MS = 24 * 60 * 60_000;
/** The tamoxifen run the portfolio screenshot shows — the default public example. */
const DEFAULT_FEATURED_RUNS = ["94b73e48-3e86-408b-9887-e2a7d78a2e26"];
const DEFAULT_PUBLIC_RUNS_PER_IP_PER_DAY = 2;
const DEFAULT_PUBLIC_RUNS_PER_DAY = 20;

/** A non-negative integer env var, or `fallback` when unset/invalid. 0 is meaningful (it turns
 * public runs off). */
function envCount(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** The session token is derived from the password — an HMAC over a fixed label, keyed by a
 * hash of the password — so no session store is needed, holding the token reveals nothing
 * about the password, and rotating EGM_BASIC_AUTH_PASS logs every device out at once. */
function sessionTokenFor(password: string): string {
  const key = createHash("sha256").update(`egm-session-v1:${password}`).digest();
  return createHmac("sha256", key).update("session-ok").digest("hex");
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // malformed percent-encoding — ignore that cookie
    }
  }
  return out;
}

function sessionCookieHeader(value: string, maxAgeSeconds: number, secure: boolean): string {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** `Authorization: Basic` check kept for scripted clients (curl, a future MCP adapter) — the
 * browser never sees a `WWW-Authenticate` challenge anymore, so no dialog is ever triggered. */
function basicHeaderMatches(header: string | undefined, user: string, pass: string): boolean {
  if (!header || !/^basic /i.test(header)) return false;
  const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  const i = decoded.indexOf(":");
  if (i < 0) return false;
  const userOk = safeEqual(decoded.slice(0, i), user);
  const passOk = safeEqual(decoded.slice(i + 1), pass);
  return userOk && passOk;
}

const bodySchema = z
  .object({
    subjects: z.array(z.string().trim().min(1)).min(1).optional(),
    drug: z.string().trim().min(1).optional(),
    context: z
      .string()
      .max(CONTEXT_MAX, {
        message: `context must be at most ${CONTEXT_MAX} characters — do not enter patient information`,
      })
      .optional(),
    analyst_note: z.string().optional(),
    drug_roles: z.array(z.enum(SCOPED_DRUG_ROLES)).min(1).optional(),
    provider: z.string().trim().min(1).optional(),
  })
  .refine((b) => (b.subjects && b.subjects.length > 0) || b.drug !== undefined, {
    message: "either subjects (non-empty array) or drug is required",
  });

const feedbackSchema = z.object({
  cell: z.string().optional(),
  study_ref: z.string().optional(),
  type: z.enum(["missed_study", "misclassified", "other"]),
  note: z.string().min(1),
});

function toMapRunInput(body: z.infer<typeof bodySchema>): MapRunInput {
  const subjects = body.subjects && body.subjects.length > 0 ? body.subjects : [body.drug as string];
  const input: MapRunInput = { subjects };
  if (body.context !== undefined) input.context = body.context;
  if (body.analyst_note !== undefined) input.analyst_note = body.analyst_note;
  if (body.drug_roles !== undefined) input.drug_roles = [...new Set(body.drug_roles)];
  return input;
}

/** Simple per-IP token bucket: `max` requests per `windowMs`, refilled by dropping expired
 * timestamps rather than a true token-bucket refill rate — sufficient for the "5/min on an
 * expensive POST" requirement in security-privacy.md. */
function createRateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return {
    /** Whether a hit would be allowed right now, without recording one. */
    peek(ip: string): boolean {
      const now = Date.now();
      return (hits.get(ip) ?? []).filter((t) => now - t < windowMs).length < max;
    },
    check(ip: string): boolean {
      const now = Date.now();
      const timestamps = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
      if (timestamps.length >= max) {
        hits.set(ip, timestamps);
        return false;
      }
      timestamps.push(now);
      hits.set(ip, timestamps);
      return true;
    },
  };
}

export interface BuildAppOptions {
  store?: Store;
  runPipelineFn?: RunPipelineFn;
  hasAnthropicKey?: () => boolean;
  idGen?: () => string;
  now?: () => number;
  rateLimit?: { max: number; windowMs: number };
  logger?: boolean;
  /** Env read for GET /api/providers and per-profile availability checks in POST /api/runs.
   * Defaults to process.env; tests inject a plain object instead — never real env / network.
   * The default-profile check (no `provider` in the request body) still goes through
   * `hasAnthropicKey` above for backward compatibility with existing test seams. */
  providerEnv?: ProviderEnv;
  /** Directory of the built web app to serve at `/`, with an SPA fallback to `index.html` for
   * any non-`/api` GET that doesn't match a static file. Defaults to `EGM_WEB_DIST` (resolved
   * against the api package root) or `../web/dist` when unset. Static serving is skipped
   * entirely when the resolved directory doesn't exist (e.g. local `pnpm dev`, or api-only
   * tests) — `/api/*` and `/health` are unaffected either way. Tests pass a fixture dir here. */
  webDist?: string;
  /** Developer workbench login. `EGM_BASIC_AUTH_PASS` (read from `process.env` by default, or
   * these overrides in tests) is the workbench password: `/workbench` without the session
   * cookie gets the login page (POST /login sets the cookie), and the run listing / any
   * non-public run answer 401 / 404. `EGM_BASIC_AUTH_USER` additionally lets scripted clients
   * send an `Authorization: Basic user:pass` header instead. The public demo (`/`, featured
   * runs, a visitor's own runs) never needs it. Unset: the workbench is open outside
   * production and closed in production (see `production`). */
  basicAuthUser?: string;
  basicAuthPass?: string;
  /** With no password configured, production closes the workbench (fail closed) where any
   * other environment leaves it open for local dev. Defaults to NODE_ENV === "production". */
  production?: boolean;
  /** Run ids every visitor may open — the public examples. Defaults to `EGM_FEATURED_RUNS`
   * (comma-separated) or DEFAULT_FEATURED_RUNS. */
  featuredRuns?: string[];
  /** Rolling 24-hour caps on runs started without workbench access (each run spends LLM
   * credits). Defaults to `EGM_PUBLIC_RUNS_PER_IP_PER_DAY` / `EGM_PUBLIC_RUNS_PER_DAY`; 0 turns
   * public runs off. */
  publicRunLimits?: { perIpPerDay: number; perDay: number };
  /** Tests build the app from a checkout where these always exist; deployments must not skip it. */
  skipRuntimeFilesCheck?: boolean;
}


/** The prompt files and taxonomy the pipeline reads at run time. Missing = misbuilt artifact. */
export function assertRuntimeFiles(): void {
  const required = [
    path.join(PROMPTS_DIR, "screen.v3.md"),
    path.join(PROMPTS_DIR, "classify.v1.md"),
    path.join(PROMPTS_DIR, "classify.v2.md"),
    DEFAULT_DESIGN_SHEET_PATH,
    path.join(PROMPTS_DIR, "synthesize.v3.md"),
    path.join(PROMPTS_DIR, "research-agenda.v1.md"),
    DEFAULT_TAXONOMY_PATH,
  ];
  const missing = required.filter((f) => !existsSync(f));
  if (missing.length > 0) {
    throw new Error(
      `Runtime files missing from this build: ${missing.join(", ")}. ` +
        "The image must include prompts/ and taxonomy/ (check Dockerfile COPY and .dockerignore).",
    );
  }
}

export function buildApp(opts: BuildAppOptions = {}): FastifyInstance {
  // trustProxy: behind Railway's edge, request.ip must come from X-Forwarded-For or the login limiter treats everyone as one client.
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true });

  // Fail at boot, not on the first run, if the files every stage reads are missing from the
  // deployed artifact. First deploy shipped without prompts/ (excluded by .dockerignore) and
  // the first user-facing symptom was a progress bar that never moved.
  if (!opts.skipRuntimeFilesCheck) assertRuntimeFiles();

  const store = opts.store ?? createStore();
  const idGen = opts.idGen ?? randomUUID;
  const now = opts.now ?? (() => Date.now());
  const checkAnthropicKey = opts.hasAnthropicKey ?? hasAnthropicKeyDefault;
  const providerEnv: ProviderEnv = opts.providerEnv ?? process.env;
  const rateLimiter = createRateLimiter(opts.rateLimit?.max ?? 5, opts.rateLimit?.windowMs ?? 60_000);

  // One cached deps bag per requested profile id — a run's model client (and everything else
  // in RunPipelineDeps) is built once per profile, not once per process, so two queued runs
  // naming two different profiles each get a client built from their own profile.
  const depsCache = new Map<string, RunPipelineDeps>();
  const defaultRunPipelineFn: RunPipelineFn = async (input, onEvent, profileId) => {
    let deps = depsCache.get(profileId);
    if (!deps) {
      deps = createRunPipelineDeps(undefined, profileId);
      depsCache.set(profileId, deps);
    }
    return runPipeline(input, deps, onEvent);
  };
  const runPipelineFn = opts.runPipelineFn ?? defaultRunPipelineFn;

  // The queue is in-memory: a restart loses any in-flight job. Never leave its row looking
  // alive — mark it failed with the real reason so the UI can say so (FM-7: no guessed cause).
  const ORPHANABLE = new Set(["queued", "retrieving", "screening", "classifying", "synthesizing"]);
  for (const item of store.listRuns()) {
    if (!ORPHANABLE.has(item.status)) continue;
    const run = store.getRun(item.id);
    if (!run) continue;
    store.updateRun({
      ...run,
      status: "failed",
      error: { class: "unknown", message: "The server restarted while this run was in progress; in-flight runs do not survive a restart. Run it again." },
    });
  }

  // The queue logs the pipeline lifecycle (run started/finished/failed, and one line per
  // quarantined batch) through Fastify's own logger, so those lines are the same structured
  // JSON as the request lines Railway already ingests — the deployed API used to log every
  // HTTP request in detail and nothing at all about the runs, which is what made a "partial"
  // run diagnosable only by reading its JSON blob out of SQLite by hand. `app.log` is a
  // no-op logger when `opts.logger` is false (the test default), so tests stay silent.
  // EGM_QUEUE_CONCURRENCY moves the lane count without a deploy — the right ceiling depends on
  // the API account's rate limits, which are not knowable from here (see DEFAULT_QUEUE_CONCURRENCY).
  const queueConcurrency = Number(process.env.EGM_QUEUE_CONCURRENCY);
  const queue = createQueue(store, runPipelineFn, app.log, {
    ...(Number.isFinite(queueConcurrency) && queueConcurrency > 0 ? { concurrency: queueConcurrency } : {}),
  });

  void app.register(cors, { origin: true });

  // Developer workbench login (security-privacy.md). The public demo — the SPA at `/`, the
  // featured runs, a visitor's own runs — never needs it; `/workbench`, the run listing and
  // every other run do. Never log `authPass` — it's only ever compared, never written to
  // app.log or a response.
  const authUser = opts.basicAuthUser ?? process.env.EGM_BASIC_AUTH_USER;
  const authPass = opts.basicAuthPass ?? process.env.EGM_BASIC_AUTH_PASS;
  const production = opts.production ?? process.env.NODE_ENV === "production";
  // `Secure` everywhere except an explicit development run — Chrome/Firefox accept Secure
  // cookies on http://localhost anyway; NODE_ENV=production is set in the Dockerfile.
  const secureCookies = process.env.NODE_ENV !== "development";
  const sessionToken = authPass ? sessionTokenFor(authPass) : undefined;

  /** Workbench access: a session cookie or Basic header when a password is set; with none,
   * open outside production and closed in it, so a deploy that forgets the variable exposes
   * nothing. */
  const isDeveloper = (request: FastifyRequest): boolean => {
    if (!authPass || !sessionToken) return !production;
    const cookie = parseCookies(request.headers.cookie)[SESSION_COOKIE];
    if (cookie !== undefined && safeEqual(cookie, sessionToken)) return true;
    return authUser !== undefined && authUser !== "" && basicHeaderMatches(request.headers.authorization, authUser, authPass);
  };

  const featuredRuns = new Set(
    opts.featuredRuns ??
      (process.env.EGM_FEATURED_RUNS !== undefined
        ? process.env.EGM_FEATURED_RUNS.split(",").map((s) => s.trim()).filter((s) => s !== "")
        : DEFAULT_FEATURED_RUNS),
  );
  const publicPerIp = createRateLimiter(
    opts.publicRunLimits?.perIpPerDay ?? envCount("EGM_PUBLIC_RUNS_PER_IP_PER_DAY", DEFAULT_PUBLIC_RUNS_PER_IP_PER_DAY),
    DAY_MS,
  );
  const publicPerDay = createRateLimiter(
    opts.publicRunLimits?.perDay ?? envCount("EGM_PUBLIC_RUNS_PER_DAY", DEFAULT_PUBLIC_RUNS_PER_DAY),
    DAY_MS,
  );

  // The runs a browser started without workbench access, as `id~id~….<hmac>` in an HttpOnly
  // cookie — so a visitor can watch their own run while knowing a run id alone (the old open
  // listing exposed every id) is not enough. Keyed from the password when there is one, so it
  // survives restarts; otherwise a per-process key (a restart just forgets them).
  const ownedRunsKey = authPass ? createHash("sha256").update(`egm-runs-v1:${authPass}`).digest() : randomBytes(32);
  const signRunIds = (ids: string[]): string => createHmac("sha256", ownedRunsKey).update(ids.join("~")).digest("hex");
  const ownedRuns = (request: FastifyRequest): string[] => {
    const raw = parseCookies(request.headers.cookie)[OWNED_RUNS_COOKIE];
    if (!raw) return [];
    const dot = raw.lastIndexOf(".");
    if (dot < 0) return [];
    const ids = dot === 0 ? [] : raw.slice(0, dot).split("~");
    return safeEqual(raw.slice(dot + 1), signRunIds(ids)) ? ids : [];
  };
  const ownedRunsCookieHeader = (ids: string[]): string =>
    `${OWNED_RUNS_COOKIE}=${encodeURIComponent(`${ids.join("~")}.${signRunIds(ids)}`)}; Path=/; Max-Age=${OWNED_RUNS_MAX_AGE_S}; HttpOnly; SameSite=Lax${secureCookies ? "; Secure" : ""}`;

  /** Unreadable runs answer the same 404 as missing ones, so probing ids confirms nothing. */
  const canReadRun = (request: FastifyRequest, id: string): boolean =>
    featuredRuns.has(id) || isDeveloper(request) || ownedRuns(request).includes(id);

  const isWorkbenchPath = (pathname: string): boolean => pathname === "/workbench" || pathname.startsWith("/workbench/");

  if (!authPass) {
    // Closed workbench (production, no password): say so plainly rather than serve a login
    // page nobody can get past.
    app.addHook("onRequest", async (request, reply) => {
      const pathname = request.url.split("?")[0] ?? request.url;
      if (!isWorkbenchPath(pathname) || isDeveloper(request)) return;
      return reply.code(401).type("text/plain; charset=utf-8").send("Workbench access is not configured on this server.");
    });
  }

  if (authPass) {
    const loginLimiter = createRateLimiter(LOGIN_ATTEMPTS_MAX, LOGIN_ATTEMPTS_WINDOW_MS);
    const sendLoginPage = (reply: FastifyReply, status: number, error?: string): FastifyReply =>
      reply.code(status).type("text/html; charset=utf-8").header("cache-control", "no-store").send(renderLoginPage(error));

    // The login form posts urlencoded; Fastify only parses JSON out of the box and one field
    // doesn't warrant @fastify/formbody.
    app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 4096 }, (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    });

    app.post("/login", async (request, reply) => {
      if (!loginLimiter.check(request.ip)) {
        return sendLoginPage(reply, 429, "Too many attempts from this address. Try again in 15 minutes.");
      }
      const body = request.body as { password?: unknown } | null | undefined;
      const password = typeof body?.password === "string" ? body.password : "";
      if (!safeEqual(password, authPass)) {
        return sendLoginPage(reply, 401, "That password didn't match. Check it and try again.");
      }
      return reply
        .header("set-cookie", sessionCookieHeader(sessionToken as string, SESSION_MAX_AGE_S, secureCookies))
        .header("cache-control", "no-store")
        .redirect("/workbench", 303);
    });

    app.get("/logout", async (_request, reply) =>
      reply
        .header("set-cookie", sessionCookieHeader("", 0, secureCookies))
        .header("cache-control", "no-store")
        .redirect("/", 303),
    );

    // Async hook with a single send path — the previous basic-auth wiring resolved its
    // validate callback twice, which ran the static handler twice and interleaved two file
    // streams into one response (every asset over 64 KiB arrived scrambled on the first
    // deploy). staticAndAuth.test.ts pins the byte-exact 300 KiB case. Only workbench pages
    // are gated here; API routes check access themselves (isDeveloper / canReadRun), since
    // most of the API is public.
    app.addHook("onRequest", async (request, reply) => {
      const pathname = request.url.split("?")[0] ?? request.url;
      if (!isWorkbenchPath(pathname) || isDeveloper(request)) return;
      // A workbench page without a session is answered with the login page itself (200 — it
      // IS the page for this URL until you sign in), never the app.
      return sendLoginPage(reply, 200);
    });
  }

  app.get("/health", async () => ({ ok: true }));

  /** What the SPA needs to decide between the public page and the workbench. */
  app.get("/api/session", async (request) => ({ workbench: isDeveloper(request), login: Boolean(authPass) }));

  /** The public example runs, as list summaries; ids that don't exist in this store are skipped. */
  app.get("/api/featured", async () => store.listRuns().filter((r) => featuredRuns.has(r.id)));

  app.get("/api/providers", async () => {
    return { default: defaultProfileId(providerEnv), profiles: listProfiles(providerEnv) };
  });

  app.post("/api/runs", async (request, reply) => {
    if (!rateLimiter.check(request.ip)) {
      return reply.code(429).send({ error: { class: "rate_limit", message: "too many run requests from this IP; try again shortly" } });
    }

    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { message: parsed.error.issues.map((i) => i.message).join("; ") } });
    }

    // Public runs always use the server's default profile; choosing one is a workbench tool.
    const developer = isDeveloper(request);
    const requestedProvider = developer ? parsed.data.provider : undefined;
    const profileId = requestedProvider ?? defaultProfileId(providerEnv);

    if (requestedProvider !== undefined) {
      const knownIds = listProfiles(providerEnv).map((p) => p.id);
      if (!knownIds.includes(requestedProvider)) {
        return reply.code(400).send({
          error: { message: `unknown provider "${requestedProvider}" — expected one of: ${knownIds.join(", ")}` },
        });
      }
    }

    const providerAvailable =
      requestedProvider === undefined
        ? checkAnthropicKey()
        : (listProfiles(providerEnv).find((p) => p.id === profileId)?.available ?? false);

    if (!providerAvailable) {
      const missing =
        requestedProvider === undefined
          ? missingProviderEnvVar(providerEnv)
          : missingProviderEnvVar(providerEnv, profileId);
      return reply.code(503).send({
        error: {
          class: "config",
          message: `${missing ?? "the model provider key"} is not configured on the server; profile '${profileId}' is unavailable`,
        },
      });
    }

    // Daily caps on public runs, counted only for runs that would actually start (checked after
    // validation and the provider check, and both peeked before either is recorded).
    if (!developer) {
      if (!publicPerIp.peek(request.ip) || !publicPerDay.peek("all")) {
        return reply.code(429).send({
          error: {
            class: "rate_limit",
            message: "The public demo's daily run limit has been reached. Try again tomorrow, or open the example run.",
          },
        });
      }
      publicPerIp.check(request.ip);
      publicPerDay.check("all");
    }

    const input = toMapRunInput(parsed.data);
    const id = idGen();
    const createdAt = new Date(now()).toISOString();
    store.insertRun(id, input, createdAt);
    queue.enqueue(id, input, profileId);

    if (!developer) {
      const owned = [...ownedRuns(request).filter((r) => r !== id), id].slice(-OWNED_RUNS_MAX);
      reply.header("set-cookie", ownedRunsCookieHeader(owned));
    }
    return reply.code(202).send({ run_id: id });
  });

  app.get("/api/runs/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const run = canReadRun(request, id) ? store.getRun(id) : undefined;
    if (!run) return reply.code(404).send({ error: { message: `run ${id} not found` } });
    return run;
  });

  app.get("/api/runs", async (request, reply) => {
    if (!isDeveloper(request)) return reply.code(401).send({ error: { message: "unauthorized" } });
    return store.listRuns();
  });

  app.get("/api/runs/:id/events", async (request, reply) => {
    const { id } = request.params as { id: string };
    const run = canReadRun(request, id) ? store.getRun(id) : undefined;
    if (!run) return reply.code(404).send({ error: { message: `run ${id} not found` } });

    reply.raw.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });

    const write = (event: PipelineEvent): void => {
      reply.raw.write(`event: step\ndata: ${JSON.stringify(event)}\n\n`);
    };

    for (const event of queue.eventsSoFar(id)) write(event);

    const isTerminal = (event: PipelineEvent): boolean =>
      event.status === "failed" || (event.step === "research_agenda" && event.status === "done");

    const alreadyTerminal = run.status === "done" || run.status === "partial" || run.status === "failed";

    if (alreadyTerminal) {
      reply.raw.end();
      return reply;
    }

    const heartbeat = setInterval(() => {
      reply.raw.write(": heartbeat\n\n");
    }, 15_000);

    const unsubscribe = queue.subscribe(id, (event) => {
      write(event);
      if (isTerminal(event)) {
        clearInterval(heartbeat);
        unsubscribe();
        reply.raw.end();
      }
    });

    request.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });

    return reply;
  });

  app.post("/api/runs/:id/feedback", async (request, reply) => {
    const { id } = request.params as { id: string };
    const run = canReadRun(request, id) ? store.getRun(id) : undefined;
    if (!run) return reply.code(404).send({ error: { message: `run ${id} not found` } });

    const parsed = feedbackSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { message: parsed.error.issues.map((i) => i.message).join("; ") } });
    }

    const feedbackInput: import("./db.js").FeedbackInput = { type: parsed.data.type, note: parsed.data.note };
    if (parsed.data.cell !== undefined) feedbackInput.cell = parsed.data.cell;
    if (parsed.data.study_ref !== undefined) feedbackInput.study_ref = parsed.data.study_ref;

    const createdAt = new Date(now()).toISOString();
    const row = store.insertFeedback(id, feedbackInput, createdAt);
    return reply.code(201).send(row);
  });

  // Static web app + SPA fallback. Skipped entirely when the dist dir doesn't exist (local
  // `pnpm dev`, or api-only tests never pass a fixture) — `/api/*` and `/health` are registered
  // above regardless and always win, since @fastify/static's wildcard route only catches
  // requests no earlier route matched.
  const webDistDir = opts.webDist ?? path.resolve(API_PACKAGE_ROOT, process.env.EGM_WEB_DIST ?? "../web/dist");
  if (existsSync(webDistDir)) {
    void app.register(fastifyStatic, { root: webDistDir });
    app.setNotFoundHandler((request, reply) => {
      if (request.method !== "GET" || request.url.startsWith("/api")) {
        return reply.code(404).send({ error: { message: "not found" } });
      }
      return reply.sendFile("index.html", webDistDir);
    });
  }

  return app;
}

async function main(): Promise<void> {
  const app = buildApp({ logger: true });
  const port = Number(process.env.PORT ?? 3001);
  try {
    await app.listen({ port, host: "0.0.0.0" });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

// Only boot the HTTP listener when this module is the process entry point — importing it for
// tests (buildApp) must never bind a port.
const isMain = process.argv[1] !== undefined && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  void main();
}
