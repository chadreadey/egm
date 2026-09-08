// HTTP API (EGM-3, EGM-12). Routes per docs/03-engineering/api-contracts.md, adjusted for
// ADR-013/ADR-016 (a run covers all indications; input is subjects[] + optional context /
// analyst_note — the doc's older `{drug, indication, context}` body predates those ADRs; POST
// /api/runs accepts `drug` as sugar for `subjects:[drug]` for backward-compatible callers).
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { MapRunInput } from "@egm/shared";
import { runPipeline, type PipelineEvent, type RunPipelineDeps } from "@egm/pipeline";
import { createStore, type Store } from "./db.js";
import { createQueue, type RunPipelineFn } from "./queue.js";
import { createRunPipelineDeps, hasAnthropicKey as hasAnthropicKeyDefault } from "./deps.js";
import { defaultProfileId, listProfiles, missingProviderEnvVar, type ProviderEnv } from "@egm/pipeline";

const CONTEXT_MAX = 200;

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
  return input;
}

/** Simple per-IP token bucket: `max` requests per `windowMs`, refilled by dropping expired
 * timestamps rather than a true token-bucket refill rate — sufficient for the "5/min on an
 * expensive POST" requirement in security-privacy.md. */
function createRateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return {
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
}

export function buildApp(opts: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });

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

  const queue = createQueue(store, runPipelineFn);

  void app.register(cors, { origin: true });

  app.get("/health", async () => ({ ok: true }));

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

    const requestedProvider = parsed.data.provider;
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

    const input = toMapRunInput(parsed.data);
    const id = idGen();
    const createdAt = new Date(now()).toISOString();
    store.insertRun(id, input, createdAt);
    queue.enqueue(id, input, profileId);

    return reply.code(202).send({ run_id: id });
  });

  app.get("/api/runs/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const run = store.getRun(id);
    if (!run) return reply.code(404).send({ error: { message: `run ${id} not found` } });
    return run;
  });

  app.get("/api/runs", async () => {
    return store.listRuns();
  });

  app.get("/api/runs/:id/events", async (request, reply) => {
    const { id } = request.params as { id: string };
    const run = store.getRun(id);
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
    const run = store.getRun(id);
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
