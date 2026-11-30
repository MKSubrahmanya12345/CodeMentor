FROM node:20-bookworm-slim AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/worker/package.json apps/worker/tsconfig.json ./apps/worker/

RUN if [ -f package-lock.json ]; then npm ci --workspaces; else npm install --workspaces; fi

COPY packages/shared/src ./packages/shared/src
COPY apps/worker/src ./apps/worker/src

RUN npm --workspace=@codementor/shared run build && npm --workspace=@codementor/worker run build

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 python3-pip git ca-certificates && \
    pip3 install --no-cache-dir --break-system-packages semgrep && \
    rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=builder /app/apps/worker/dist ./apps/worker/dist

RUN mkdir -p /workspaces && chown -R node:node /workspaces /app
USER node

CMD ["node", "apps/worker/dist/index.js"]
