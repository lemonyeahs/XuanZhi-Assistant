#!/usr/bin/env sh
set -eu

run_as_node() {
  su -m -s /bin/sh node -c "$*"
}

run_as_sidecar() {
  su -m -s /bin/sh sidecar -c "$*"
}

fix_openclaw_config_permissions() {
  if [ -f "$OPENCLAW_CONFIG_PATH" ]; then
    chown node:xuanzhi "$OPENCLAW_CONFIG_PATH" 2>/dev/null || true
    chmod 660 "$OPENCLAW_CONFIG_PATH" 2>/dev/null || true
  fi
}

mkdir -p \
  "$WORKSPACE/files" \
  "$WORKSPACE/sessions" \
  "$WORKSPACE/memory" \
  "$WORKSPACE/skills" \
  "$WORKSPACE/config" \
  "$WORKSPACE/.openclaw" \
  "$WORKSPACE/.openclaw/workspace"

chown -R root:xuanzhi "$WORKSPACE"
chown -R node:xuanzhi "$WORKSPACE/.openclaw"
chown -R sidecar:xuanzhi "$WORKSPACE/skills" "$WORKSPACE/config" "$WORKSPACE/.xuanzhi" 2>/dev/null || true
chmod 2775 "$WORKSPACE"
find "$WORKSPACE" -type d -exec chmod 2775 {} \;
find "$WORKSPACE" -type f -exec chmod 664 {} \; 2>/dev/null || true
find "$WORKSPACE/.xuanzhi/disabled-skills" -type d -exec chmod 700 {} \; 2>/dev/null || true
find "$WORKSPACE/.xuanzhi/disabled-skills" -type f -exec chmod 600 {} \; 2>/dev/null || true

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
  fix_openclaw_config_permissions
fi

run_as_node "openclaw config set gateway.auth.mode token >/dev/null 2>&1 || true"
run_as_node "openclaw config set gateway.auth.token '${OPENCLAW_GATEWAY_TOKEN:-xuanzhi-sidecar-dev-token}' >/dev/null 2>&1 || true"
fix_openclaw_config_permissions

start_gateway() {
  run_as_node "openclaw gateway run \
    --bind loopback \
    --port "$OPENCLAW_GATEWAY_PORT" \
    --allow-unconfigured"
}

start_gateway &

gateway_pid="$!"

run_as_sidecar "node /app/sidecar/main.mjs" &
sidecar_pid="$!"

trap 'kill "$sidecar_pid" "$gateway_pid" 2>/dev/null || true; wait 2>/dev/null || true' INT TERM

wait "$sidecar_pid"
