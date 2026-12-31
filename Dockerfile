# syntax=docker/dockerfile:1
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM base AS build
ARG BUILD_SHA=dev
ARG BUILD_TIME=
ENV NEXT_PUBLIC_BUILD_SHA=$BUILD_SHA NEXT_PUBLIC_BUILD_TIME=$BUILD_TIME
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM base AS runner
ARG BUILD_SHA=dev
ARG BUILD_TIME=
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_PUBLIC_BUILD_SHA=$BUILD_SHA NEXT_PUBLIC_BUILD_TIME=$BUILD_TIME
# ffmpeg cuts clips and burns subtitles into videos
RUN apk add --no-cache ffmpeg && addgroup -S app && adduser -S app -G app && mkdir -p /app/uploads && chown app:app /app/uploads
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
# Migrations and the create-admin script run from /tools with full dependencies
COPY --from=deps /app/node_modules /tools/node_modules
COPY package.json /tools/
COPY drizzle /tools/drizzle
COPY scripts /tools/scripts
COPY src/db/schema.ts /tools/src/db/schema.ts
COPY src/lib/format.ts /tools/src/lib/format.ts
USER app
EXPOSE 3000
CMD ["node", "server.js"]
