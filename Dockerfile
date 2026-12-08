# One image, one process: the API, which also serves the built web app (APP_ENV=production).
# Build from the repository root: docker build -t who-got-paid .
# Adapted from the author's earlier project Autonomous Launchpad.
FROM node:26-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN npm run build -w @wgp/web

ENV NODE_ENV=production \
    APP_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    TRUST_PROXY=true

USER node
WORKDIR /app/apps/api
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Migrations run at start.
CMD ["node", "--import", "tsx", "src/index.ts"]
