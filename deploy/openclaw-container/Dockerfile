# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim

ARG OPENCLAW_PACKAGE=openclaw
ARG OPENCLAW_VERSION=2026.5.22

ENV OPENCLAW_HOME=/workspace/.openclaw
ENV OPENCLAW_GATEWAY_PORT=18789
ENV HOME=/workspace
ENV NODE_ENV=production

WORKDIR /app

RUN corepack enable \
  && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git tini \
  && rm -rf /var/lib/apt/lists/* \
  && useradd -m -u 10001 -d /workspace agent

RUN npm install -g "${OPENCLAW_PACKAGE}@${OPENCLAW_VERSION}"

COPY start-openclaw.sh /app/start-openclaw.sh
RUN chmod +x /app/start-openclaw.sh \
  && chown -R agent:agent /workspace

USER agent
VOLUME ["/workspace/.openclaw", "/workspace/workspace"]
EXPOSE 18789

ENTRYPOINT ["tini", "--"]
CMD ["/app/start-openclaw.sh"]

