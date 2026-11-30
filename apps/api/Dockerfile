FROM node:20-bookworm-slim AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/

RUN if [ -f package-lock.json ]; then npm ci --workspaces; else npm install --workspaces; fi

COPY packages/shared/src ./packages/shared/src
COPY apps/api/src ./apps/api/src

RUN npm --workspace=@codementor/shared run build && npm --workspace=@codementor/api run build

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY migrations ./migrations

RUN mkdir -p /workspaces && chown -R node:node /workspaces /app
USER node

EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
