# --platform=$BUILDPLATFORM: this stage only compiles TypeScript to dist/
# (architecture-independent), so in a multi-arch `docker buildx` run it
# executes once on the builder's native arch instead of per target arch
# under QEMU. The production stage below stays per-architecture — its
# `npm ci --omit=dev` resolves native prebuilds (argon2, canvas) for the
# target platform: the lockfile lists every platform's optional prebuild
# package and npm ci installs only the one matching the running os/cpu/libc.
#
# Base images are pinned by tag AND multi-arch digest so a rebuild of the
# same commit gets the same Node and Alpine. Dependabot (docker ecosystem,
# .github/dependabot.yml) bumps both weekly; keep the two FROM lines equal.
FROM --platform=$BUILDPLATFORM node:26.14.0-alpine3.25@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS build
WORKDIR /app

# npm ci: installs exactly what package-lock.json says, fails if it is out
# of sync with package.json. The lockfile is required, hence no glob.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json drizzle.config.ts ./
COPY src ./src
COPY scripts ./scripts

RUN npm run build

# --- test stage -------------------------------------------------------------
# Reuses the build stage (full dev dependencies + source already present) and
# layers in the test files. Runs migrations then the DB-gated suite entirely
# inside the container, so no Node/npm is needed on the host — only Docker.
# Kept BEFORE the final production stage so the default build target stays prod.
FROM build AS test
ENV NODE_ENV=test
COPY vitest.config.ts ./
COPY tests ./tests
ENTRYPOINT ["sh", "scripts/docker-test-entrypoint.sh"]

FROM node:26.14.0-alpine3.25@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb
WORKDIR /app
ENV NODE_ENV=production

# Drop root before executing user code. The node image ships a `node` user
# (uid 1000) — chown the workdir so it can write to its own dist / node_modules.
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
  && npm cache clean --force \
  && chown -R node:node /app
COPY --from=build --chown=node:node /app/dist ./dist

USER node
EXPOSE 3000
# /health runs `SELECT 1`, so "healthy" means the server answers AND reaches
# Postgres. node:alpine has no curl; Node's built-in fetch does the probe.
# start-period covers boot migrations. docker-compose*.yml restate this
# check so `service_healthy` also works with images built before it existed.
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/entry/server.js"]
