# Build context: repository root (see docker-compose.yml)
FROM oven/bun:1.3.3-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
RUN bun install --frozen-lockfile --production --filter '@bss/api'

FROM oven/bun:1.3.3-slim
WORKDIR /app
ENV NODE_ENV=production PORT=4100
COPY --from=deps /app /app
COPY packages/core packages/core
COPY apps/api apps/api
WORKDIR /app/apps/api
USER bun
EXPOSE 4100
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD bun -e "fetch('http://localhost:4100/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# apply pending migrations, then start
CMD ["sh", "-c", "bun src/db/migrate.ts && exec bun src/index.ts"]
