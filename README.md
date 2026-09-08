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
