# Build context: repository root (see docker-compose.yml)
FROM node:22-slim AS build
RUN npm install -g bun@1.3.3
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
RUN bun install --frozen-lockfile --filter '@bss/web'
COPY packages/core packages/core
COPY apps/web apps/web
# The /api/v1 proxy target is baked into the build (Next.js rewrites are resolved at build time)
ARG API_INTERNAL_URL=http://api:4100
ENV API_INTERNAL_URL=$API_INTERNAL_URL NEXT_TELEMETRY_DISABLED=1 DOCKER_BUILD=1
RUN cd apps/web && npx next build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static apps/web/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]
