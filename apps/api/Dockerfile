# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps
WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY plugins/xuanzhi-artifacts/package.json plugins/xuanzhi-artifacts/package.json

RUN corepack pnpm install --frozen-lockfile

FROM deps AS build
WORKDIR /app

COPY . .
RUN corepack pnpm --filter @xuanzhi/shared build \
  && corepack pnpm --filter @xuanzhi/api build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

RUN corepack enable

RUN apt-get update \
  && apt-get install -y --no-install-recommends docker.io \
  && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN corepack pnpm install --frozen-lockfile --prod --filter @xuanzhi/api...

COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY capabilities capabilities

EXPOSE 3000

CMD ["node", "apps/api/dist/main.js"]
