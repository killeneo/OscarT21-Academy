# Production image of the web app (Next.js standalone server). Built by ../docker-compose.prod.yml; see
# ../docs/deploy-vps.md. Contains no secrets: every secret comes from the environment at run time.
# NEXT_PUBLIC_SITE_URL is a build argument because canonical/sitemap URLs are rendered at build time.

FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:24-bookworm-slim AS build
WORKDIR /app
ARG NEXT_PUBLIC_SITE_URL
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_OUTPUT=standalone \
    NEXT_TELEMETRY_DISABLED=1
RUN test -n "$NEXT_PUBLIC_SITE_URL" || (echo "Build argument NEXT_PUBLIC_SITE_URL is required" >&2; exit 1)
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    NEXT_TELEMETRY_DISABLED=1 \
    DOCUMENT_STORAGE_DIR=/data/documents
# Application files stay owned by root (read-only for the app); only the Next cache and the private document
# folder are writable by the unprivileged "node" user.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# Operator commands (migrations, role changes) run inside this image: docker compose run --rm app node scripts/...
COPY scripts/migrate.mjs scripts/user-role.mjs ./scripts/
COPY db/migrations ./db/migrations
RUN mkdir -p .next/cache /data/documents \
    && chown node:node .next/cache /data/documents \
    && chmod 700 /data/documents
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.js"]
