# Deployment

## Topology

One Railway service, one Docker image, one process. The Fastify API (`apps/api`) serves:

- `/api/*` and `/health` — its own routes (unchanged by this doc).
- everything else (any non-`/api` `GET`) — the built web app from `apps/web/dist`, with an SPA
  fallback to `index.html` for client-side routes (e.g. `/runs/abc123`).

No Vercel, no second service. `docs/03-engineering/tech-stack.md` calls for "Railway single
instance"; this is the simplest thing that satisfies it for M1. SQLite (`apps/api/src/db.ts`)
lives on a Railway **volume** mounted at `/data`, so the database (and, if configured, the
retrieval cache) survive redeploys and restarts — Railway's own filesystem is ephemeral outside
a volume.

Production runs the API straight from TypeScript source via `node --import tsx`
(`apps/api/package.json` `start` script) rather than a compiled bundle. The workspace packages
(`@egm/shared`, `@egm/pipeline`) are TS-source packages (`main: ./src/index.ts`, no build step),
so this is the simplest robust way to run them in production without introducing a bundler.
**Tradeoff:** slightly slower cold start (tsx transpiles on import) and `tsx`/`typescript`
(devDependencies) must ship in the runtime image. Revisit with `tsup`/`esbuild` into a single
file if cold-start latency or image size become a real problem — not needed at M1's scale.

## Environment variables

Set these on the Railway service (Project → Variables). Never commit real values — see
`.env.example` for the authoritative list with inline comments.

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | set by Railway | API listen port; the app reads it, do not override. |
| `EGM_DB_PATH` | recommended | SQLite file path. Set to `/data/egm.db` (the volume mount) in production; defaults to `./data/egm.db` (ephemeral) otherwise. |
| `EGM_CACHE_DIR` | optional | Retrieval-cache directory (`apps/pipeline`'s `createCache`). Set to `/data/cache` to persist it across restarts; defaults to `data/cache` relative to the process cwd (ephemeral) otherwise. |
| `EGM_WEB_DIST` | optional | Overrides where the API looks for the built web app. Default `../web/dist` resolved from the api package root — matches the Dockerfile layout; only needed for a nonstandard build output location. |
| `EGM_BASIC_AUTH_PASS` / `EGM_BASIC_AUTH_USER` | required for the workbench | Developer workbench password. The public demo (`/`, featured runs, a visitor's own runs) never needs it; `/workbench`, `GET /api/runs` and every other run do. Without a session `/workbench` serves the API's own login page (`apps/api/src/loginPage.ts`), `POST /login` sets a signed 30-day `egm_session` cookie derived from the password and redirects to `/workbench` (rotate the password to log every device out), `/logout` clears it. `EGM_BASIC_AUTH_USER` additionally accepts `Authorization: Basic user:pass` for curl/scripted clients. Unset in production = workbench closed (fail closed); see `docs/03-engineering/security-privacy.md`. |
| `EGM_FEATURED_RUNS` | optional | Comma-separated run ids anyone may open, shown as "Example runs" on the public page. Default: the tamoxifen run `94b73e48-3e86-408b-9887-e2a7d78a2e26`. |
| `EGM_PUBLIC_RUNS_PER_IP_PER_DAY` / `EGM_PUBLIC_RUNS_PER_DAY` | optional | Rolling 24h caps on runs started without workbench access (defaults 2 and 20; 0 turns public runs off). In-memory, so a restart resets them. |
| `NCBI_TOOL` / `NCBI_EMAIL` / `NCBI_API_KEY` | recommended | PubMed/NCBI etiquette (tool name + contact email in requests) and higher rate limits. |
| `GROQ_API_KEY` / `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | at least one | Model provider keys — one per profile you want available. |
| `EGM_DEFAULT_PROVIDER` | optional | Which profile (`groq` \| `claude` \| `openai` \| `custom`) `POST /api/runs` uses when the caller doesn't name one. |
| `EGM_ANTHROPIC_MODEL` / `EGM_OPENAI_MODEL` / `EGM_GROQ_MODEL` | optional | Per-profile model overrides. |
| `EGM_MODEL_BASE_URL` / `EGM_MODEL` / `EGM_MODEL_API_KEY` | optional | Generic OpenAI-compatible endpoint (profile `custom`) — OpenRouter, Google AI Studio, etc. |

Keys are read from `process.env` only, never from a committed file — production does **not**
depend on a `.env` file (`apps/api/package.json` `start` no longer uses `--env-file`; Railway
injects variables directly). `.env` / `node --env-file` stays a `pnpm dev`-only convenience.

## CI → deploy gate

`.github/workflows/ci.yml` runs on every push and PR (typecheck/lint/test) and is the
pass/fail signal shown on commits and PRs.

Deploys run through **Railway's GitHub integration** on the `egm` service, with its **Wait for
CI** setting on (Settings → Source). Railway then deploys a push to `main` only after the repo's
GitHub check suites (`ci.yml`) pass, so CI is the single gate and Railway is the single trigger.

History: until 2026-11-19 the repo deployed with the Railway CLI from an Actions job
(`deploy.yml`, now removed), on the argument that Railway's integration would ship red builds.
"Wait for CI" removes that objection, and the Actions path had been failing since 2026-10-26 on
an expired `RAILWAY_TOKEN`, so production sat three weeks behind `main` without anyone noticing
(ADR-032). There is no token to rotate now; if deploys stop, look at the service's Deployments
tab and its Source settings, not at GitHub secrets.

## Rollback

```bash
railway redeploy   # redeploys the previous successful deployment for the linked service
```

Or, from the Railway dashboard: Deployments tab → pick an earlier deployment → **Redeploy**.
Because SQLite lives on the volume, rolling back the app image does not touch existing run data
(schema changes are additive so far; a destructive migration would need its own plan).

## One-time human setup (not done by this change)

1. Create a Railway project and a service for this repo, build source = Dockerfile (`railway.json`
   at repo root already points at it).
2. Add a volume to the service, mounted at `/data`.
3. Set the environment variables above on the service (at minimum: one model provider key,
   `EGM_DB_PATH=/data/egm.db`; `EGM_CACHE_DIR=/data/cache` if you want the retrieval cache to
   persist too).
4. Connect the GitHub repo as the service's source (branch `main`) and turn on **Wait for CI** in
   Settings → Source. No GitHub Actions secrets are needed.

## What's explicitly NOT here yet

Per `docs/04-roadmap/milestones.md`, M1 is single-user with SQLite and no auth beyond optional
basic auth. **Supabase/Postgres, share links, and real user auth (magic link) arrive at M3**
("Shareable App") alongside the map library, re-run diff, and exports — none of that exists in
this deploy. Don't design against a database migration or a multi-tenant auth model until M3.

## Lessons from the first deploy (2026-09-08)

- **Volume ownership.** Railway mounts the volume over `/data` as root at container start, which
  overrides any `chown` done in the image. A non-root `USER` then fails with `SQLITE_CANTOPEN`.
  Fix in place: `docker/entrypoint.sh` runs as root only to `chown` the mount, then `exec setpriv`
  drops to `egm`. Keep this if you ever change the user or the mount path.
- **"Application not found" (404 from Railway's edge) and 502s** are normal while a deployment is
  building or crash-looping — check `railway service status --all --json` and `railway logs`
  before assuming routing is wrong.
- **A green deploy workflow means `railway up` uploaded, not that the app is healthy.** The
  Railway healthcheck on `/health` is the real signal; the workflow does not wait for it. Worth
  adding a post-deploy `curl /health` step with retries.
- **Builder.** The service config displays `RAILPACK` as its builder until the first build reads
  `railway.json`; the build log's `[runtime n/m]` stages confirm the Dockerfile was used.

