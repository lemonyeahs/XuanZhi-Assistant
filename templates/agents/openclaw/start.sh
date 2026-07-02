#!/usr/bin/env sh
set -eu

mkdir -p \
  "$WORKSPACE/files" \
  "$WORKSPACE/sessions" \
  "$WORKSPACE/memory" \
  "$WORKSPACE/skills" \
  "$WORKSPACE/config" \
  "$WORKSPACE/.openclaw" \
  "$WORKSPACE/.openclaw/workspace"

export OPENCLAW_STATE_DIR="$WORKSPACE/.openclaw"
export OPENCLAW_CONFIG_PATH="$WORKSPACE/config/openclaw.json"

if [ ! -f "$OPENCLAW_CONFIG_PATH" ]; then
  cat > "$OPENCLAW_CONFIG_PATH" <<EOF
{
  "gateway": {
    "auth": {
      "mode": "token",
      "token": "${OPENCLAW_GATEWAY_TOKEN:-xuanzhi-sidecar-dev-token}"
    }
  },
  "models": {
    "mode": "merge",
    "providers": {
      "${MODEL_PROVIDER}": {
        "baseUrl": "${MODEL_BASE_URL}",
        "apiKey": "${MODEL_API_KEY:-EMPTY}",
        "api": "openai-completions",
        "models": [
          {
            "id": "${MODEL_NAME}",
            "name": "${MODEL_NAME}",
            "reasoning": true,
            "input": ["text"],
            "cost": {
              "input": 0,
              "output": 0,
              "cacheRead": 0,
              "cacheWrite": 0
            },
            "contextWindow": 204800,
            "maxTokens": 32768,
            "api": "openai-completions"
          }
        ]
      }
    }
  }
}
EOF
fi

openclaw config set gateway.auth.mode token >/dev/null 2>&1 || true
openclaw config set gateway.auth.token "${OPENCLAW_GATEWAY_TOKEN:-xuanzhi-sidecar-dev-token}" >/dev/null 2>&1 || true

start_gateway() {
  openclaw gateway run \
    --host 0.0.0.0 \
    --port "$OPENCLAW_GATEWAY_PORT" \
    --allow-unconfigured \
  || exec openclaw gateway run \
    --bind loopback \
    --port "$OPENCLAW_GATEWAY_PORT" \
    --allow-unconfigured
}

start_gateway &

gateway_pid="$!"

node /app/sidecar/main.mjs &
sidecar_pid="$!"

trap 'kill "$sidecar_pid" "$gateway_pid" 2>/dev/null || true; wait 2>/dev/null || true' INT TERM

wait "$sidecar_pid"
