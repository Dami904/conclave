# The hosted server: built app + relay + history mirror + relayer, one process.
# Build context needs dist/ (with dist/artifacts, including the deployed circuit's
# proving key) and dist-server/, made on the machine that holds that key:
#   pnpm build && pnpm build:server && docker build -t conclave .
# The server checks the proving key's sha256 against deployments/testnet.json at start.
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
RUN corepack enable && corepack prepare pnpm@11.21.0 --activate && pnpm install --prod --frozen-lockfile && pnpm store prune
COPY deployments/testnet.json ./deployments/testnet.json
COPY dist ./dist
COPY dist-server ./dist-server
COPY scripts/docker-start.mjs ./docker-start.mjs
# Relay documents and the pool history copy: mount a persistent volume here.
ENV DATA_DIR=/data PORT=8080
# docker-start.mjs hands DATA_DIR to uid/gid 1000: fail the build if the node user is ever different.
RUN test "$(id -u node)" = 1000 && test "$(id -g node)" = 1000 && mkdir -p /data && chown node:node /data
# No USER line: hosts such as Railway mount the volume owned by root, so docker-start.mjs starts as
# root only to give /data to the node user, then drops to it before the server starts.
EXPOSE 8080
# Unhealthy when the chain cannot be read, or the pool history copy has an error or no sync in 30 minutes
# (after a 5-minute start, so the first sync has time to finish).
HEALTHCHECK --interval=60s --timeout=10s --start-period=5m CMD node -e "fetch('http://localhost:8080/health').then(r=>r.json()).then(h=>process.exit(h.ok&&!h.mirrorError&&h.mirrorSecondsSinceSync!==undefined&&h.mirrorSecondsSinceSync<=1800?0:1)).catch(()=>process.exit(1))"
CMD ["node", "docker-start.mjs"]
