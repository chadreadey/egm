# Evidence Gap Mapper

Takes a drug, retrieves and classifies the published evidence into an outcome × study-design
matrix, and surfaces the empty cells — the research gaps. Every gap claim is derived from
classified records, never asserted, and the tool ships with a measured error rate.

Source of truth for everything: `docs/`. Start with `docs/README.md`.

```bash
pnpm install
cp .env.example .env   # add keys
pnpm dev               # api :3001 (loads ./.env via node --env-file), web :5173
pnpm test
```

Layout: `apps/web` · `apps/api` · `packages/shared` · `packages/pipeline` · `packages/eval` · `taxonomy/` · `prompts/` · `docs/`

## Deploy

One Railway service: the API (`apps/api`) also serves the built web app — no separate frontend
host. `main` deploys only after CI (typecheck/lint/test) passes, through Railway's GitHub
integration with "Wait for CI" on. SQLite lives on a Railway volume mounted at `/data`.

Full topology, env vars, and rollback steps: `docs/03-engineering/deployment.md`.
