# syntax=docker/dockerfile:1

FROM ghcr.io/openclaw/openclaw:2026.6.10

USER root

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends tini \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /app/sidecar /workspace \
  && chown -R node:node /app /workspace

COPY --chown=node:node templates/agents/openclaw/sidecar /app/sidecar
COPY --chown=node:node templates/agents/openclaw/start.sh /app/start.sh
COPY --chown=node:node templates/agents/openclaw/agent.json /app/agent.json
COPY --chown=node:node capabilities /app/capabilities

RUN chmod +x /app/start.sh

USER node

ENV HOME=/workspace
ENV WORKSPACE=/workspace
ENV OPENCLAW_GATEWAY_HOST=127.0.0.1
ENV OPENCLAW_GATEWAY_PORT=18789
ENV SIDECAR_HOST=0.0.0.0
ENV SIDECAR_PORT=8787
ENV MODEL_BASE_URL=http://host.docker.internal:8000/v1
ENV MODEL_NAME=Qwen3.6-35B-A3B-NVFP4
ENV MODEL_PROVIDER=vllm

VOLUME ["/workspace"]
EXPOSE 8787

HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=12 \
  CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["tini", "--"]
CMD ["/app/start.sh"]
