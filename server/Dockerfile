# TransitPro API (Express + Prisma). Build from the repository root:
#   docker build -f server/Dockerfile -t transitpro-server .
FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app/server

# 1. Compile TypeScript (also used to run the seed: it needs the development packages)
FROM base AS build
COPY server/package*.json ./
RUN npm ci --no-audit --no-fund
COPY contracts ../contracts
COPY server ./
RUN npx prisma generate && npm run build

# 2. Only what runs
FROM base AS packages
COPY server/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server/prisma ./prisma
RUN npx prisma generate

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=packages --chown=node:node /app/server/node_modules ./node_modules
COPY --from=packages --chown=node:node /app/server/prisma ./prisma
COPY --from=build --chown=node:node /app/server/dist ./dist
COPY --chown=node:node server/package.json ./
COPY --chown=node:node server/scripts/start.cjs ./scripts/start.cjs
RUN mkdir -p uploads && chown node:node uploads
# Never root: a hole in the app does not give the whole container
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# New migrations are applied first; if one fails, the new version does not start and the old one stays online
CMD ["node", "scripts/start.cjs"]
