# --platform=$BUILDPLATFORM: the build stage's output (static dist/) is
# architecture-independent, so in a multi-arch `docker buildx` run it must
# execute ONCE on the builder's native arch instead of once per target arch
# under QEMU — the emulated npm install + tsc + vite build is what made the
# first GHCR release run take 90+ minutes. Only the nginx runtime stage
# below is per-architecture.
#
# Base images are pinned by tag AND multi-arch digest so a rebuild of the
# same commit gets the same toolchain and nginx. Dependabot (docker
# ecosystem, .github/dependabot.yml) bumps them weekly; keep the node tag in
# step with backend/Dockerfile.
FROM --platform=$BUILDPLATFORM node:26.14.0-alpine3.25@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS build
WORKDIR /app

# Build context is the repo root (see docker-compose.yml). Everything the
# frontend build touches is copied in explicitly; the repo-level
# .dockerignore keeps postgres-data/, desktop/, website/, .git/ etc. out of
# the daemon transfer.

# npm ci: installs exactly what package-lock.json says, fails if it is out
# of sync with package.json. The lockfile is required, hence no glob.
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

# shared/ must land at /shared so that /app/src/api/types.ts resolves
# '../../../shared/api-contracts' (three parents from types.ts → /shared).
# Copy it before the frontend tree so the workdir layout is deterministic.
COPY shared /shared
# The demo handler imports the pure loan engine from the backend tree
# (one source of truth for loan maths); mirror its path next to /shared.
COPY backend/src/domain/loans/engine /backend/src/domain/loans/engine
COPY frontend ./

RUN npm run build

# The nginx-unprivileged image ships the same nginx binary but runs as the
# `nginx` user (uid 101), listens on 8080 instead of 80, and doesn't need
# CAP_NET_BIND_SERVICE. docker-compose maps the host port at 8080.
FROM nginxinc/nginx-unprivileged:1.31.7-alpine3.24@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e
COPY --from=build /app/dist /usr/share/nginx/html
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
# Static-only probe (index.html via the SPA fallback): nginx is up and
# serving the bundle. Deliberately not /api/, so a backend outage doesn't
# mark the frontend unhealthy too. busybox wget ships with the Alpine base.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/"]
