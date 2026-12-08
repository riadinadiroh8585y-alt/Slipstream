# One image, one process: the Nuxt server (Nitro) serves the API under /api/v1 and the built SPA.
# Build from the repository root: docker build -t exitqueue .
# Adapted from the author's earlier project Who Got Paid.
FROM node:22-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/sim/package.json packages/sim/package.json
COPY apps/exitqueue/package.json apps/exitqueue/package.json
RUN npm ci --ignore-scripts

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/exitqueue ./apps/exitqueue
RUN npm run build -w @eq/app

FROM node:22-slim
WORKDIR /app
COPY --from=build /app/apps/exitqueue/.output ./.output
COPY --from=build /app/apps/exitqueue/drizzle ./drizzle

ENV NODE_ENV=production \
    APP_ENV=production \
    HOST=0.0.0.0 \
    PORT=8788 \
    TRUST_PROXY=true \
    COOKIE_SECURE=true \
    MIGRATIONS_DIR=/app/drizzle \
    DATABASE_URL=file:/app/data/exitqueue.db

RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8788)+'/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Migrations run at start.
CMD ["node", ".output/server/index.mjs"]
