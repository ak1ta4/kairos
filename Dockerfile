# syntax=docker/dockerfile:1

# --- Stage 1: Build monorepo workspaces (@kairos/shared, @kairos/web, @kairos/api) ---
FROM node:24-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/mcp/package.json apps/mcp/

RUN npm ci --include=dev || npm install

COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web

RUN npm run build:shared \
 && npm run build:web \
 && npm run build:api

# --- Stage 2: Production runtime (non-root, slim) ---
FROM node:24-slim AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3080 \
    DATA_DIR=/data \
    WEB_DIST_DIR=/app/apps/web/dist

WORKDIR /app

RUN groupadd --gid 1001 kairos \
 && useradd --uid 1001 --gid kairos --shell /usr/sbin/nologin --create-home kairos \
 && mkdir -p /data \
 && chown -R kairos:kairos /app /data

COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/mcp/package.json apps/mcp/

RUN npm ci --omit=dev --workspace=@kairos/shared --workspace=@kairos/api \
 || npm install --omit=dev --workspace=@kairos/shared --workspace=@kairos/api

COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/apps/api/dist apps/api/dist
COPY --from=builder /app/apps/web/dist apps/web/dist

RUN chown -R kairos:kairos /app /data

USER kairos

EXPOSE 3080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3080/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "apps/api/dist/index.js"]
