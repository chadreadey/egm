# Single-service image for Railway: the Fastify API (apps/api) serves the built web app
# (apps/web/dist) at "/" and its own routes under /api/* and /health.
# See docs/03-engineering/deployment.md for the full topology and env var table.
#
# Production runs the API straight from TypeScript source via `node --import tsx`
# (apps/api/package.json "start") rather than a tsc/bundle build — the workspace packages
# (@egm/shared, @egm/pipeline) are TS-source packages (`main: ./src/index.ts`) with no build
# step of their own, so this is the simplest robust option for M1's single-instance deploy.
# Tradeoff: slightly slower cold start (tsx transpiles on import) and dev deps (tsx, typescript)
# must ship in the runtime image — acceptable at this scale; revisit with a real bundle
# (tsup/esbuild) if cold-start time or image size become a problem.

ARG NODE_IMAGE=node:22-bookworm-slim

# ---- base: corepack + pnpm pinned from root package.json "packageManager" ----
FROM ${NODE_IMAGE} AS base
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/pipeline/package.json packages/pipeline/package.json
COPY packages/eval/package.json packages/eval/package.json
# `corepack use` reads packageManager from package.json and fetches the pinned pnpm version.
RUN corepack use pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")

# ---- deps: full install (needs build tools for better-sqlite3's native addon) ----
FROM base AS deps
# python3/make/g++ are build-time only for node-gyp (better-sqlite3); not needed at runtime.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN pnpm install --frozen-lockfile

# ---- build: compile web assets, typecheck everything ----
FROM deps AS build
COPY . .
RUN pnpm --filter @egm/web build
RUN pnpm --filter @egm/api typecheck && pnpm --filter @egm/pipeline typecheck && pnpm --filter @egm/shared typecheck

# ---- runtime ----
FROM ${NODE_IMAGE} AS runtime
RUN corepack enable
ENV NODE_ENV=production
WORKDIR /repo

# Full node_modules tree (workspace symlinks + native better-sqlite3 build) plus TS sources —
# no dev-only stripping because tsx (a devDependency) runs the app; see header note above.
COPY --from=deps /repo/node_modules /repo/node_modules
COPY --from=deps /repo/apps/api/node_modules /repo/apps/api/node_modules
COPY --from=deps /repo/packages/shared/node_modules /repo/packages/shared/node_modules
COPY --from=deps /repo/packages/pipeline/node_modules /repo/packages/pipeline/node_modules
COPY package.json pnpm-workspace.yaml ./
COPY apps/api apps/api
COPY packages/shared packages/shared
COPY packages/pipeline packages/pipeline
COPY taxonomy taxonomy
COPY prompts prompts
COPY --from=build /repo/apps/web/dist apps/web/dist
COPY --from=build /repo/apps/web/package.json apps/web/package.json

RUN groupadd --system --gid 1001 egm && useradd --system --uid 1001 --gid egm egm \
  && mkdir -p /data /data/cache && chown -R egm:egm /repo /data
# Ownership of the volume mount is fixed at runtime by the entrypoint, which then drops to `egm`.
COPY --chmod=755 docker/entrypoint.sh /entrypoint.sh
ENTRYPOINT ["/entrypoint.sh"]

EXPOSE 3001
ENV PORT=3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

WORKDIR /repo/apps/api
CMD ["node", "--import", "tsx", "src/server.ts"]
