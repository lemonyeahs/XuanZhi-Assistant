# syntax=docker/dockerfile:1

FROM ghcr.io/openclaw/openclaw:2026.6.10

USER root

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends tini \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system xuanzhi \
  && useradd --system --user-group --groups xuanzhi --home-dir /workspace --shell /usr/sbin/nologin sidecar \
  && usermod -a -G xuanzhi node \
  && mkdir -p /app/sidecar /app/capabilities /workspace \
  && chown -R root:xuanzhi /app /workspace \
  && chmod 755 /app \
  && chmod 2775 /workspace

COPY --chown=root:xuanzhi templates/agents/openclaw/sidecar /app/sidecar
COPY --chown=root:xuanzhi templates/agents/openclaw/start.sh /app/start.sh
COPY --chown=root:xuanzhi templates/agents/openclaw/agent.json /app/agent.json
COPY --chown=sidecar:sidecar capabilities /app/capabilities

RUN chmod +x /app/start.sh \
  && chmod -R 750 /app/sidecar /app/capabilities \
  && chmod -R 700 /app/capabilities \
  && chmod 640 /app/agent.json

USER root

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
