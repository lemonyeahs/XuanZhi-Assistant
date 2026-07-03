#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

if [[ -f "$ENV_FILE" && "${1:-}" != "--force" ]]; then
  cat >&2 <<EOF
Env file already exists:
  $ENV_FILE

Use --force to overwrite it.
EOF
  exit 1
fi

detect_lan_ip() {
  if command -v hostname >/dev/null 2>&1; then
    hostname -I 2>/dev/null | awk '{print $1}' || true
    return
  fi
  if command -v ip >/dev/null 2>&1; then
    ip route get 1.1.1.1 2>/dev/null | awk '{for (i=1;i<=NF;i++) if ($i=="src") {print $(i+1); exit}}' || true
  fi
}

random_token() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    date +%s | sha256sum | awk '{print $1}'
  fi
}

host_ip="${XUANZHI_HOST_IP:-$(detect_lan_ip)}"
host_ip="${host_ip:-127.0.0.1}"
public_base_url="${XUANZHI_PUBLIC_BASE_URL:-http://$host_ip:8080}"
device_name="${XUANZHI_DEVICE_NAME:-XuanZhi Server}"
device_id="${XUANZHI_DEVICE_ID:-$(hostname 2>/dev/null || echo xuanzhi-server)}"
api_token="${XUANZHI_API_TOKEN:-$(random_token)}"
postgres_password="${POSTGRES_PASSWORD:-$(random_token)}"

mkdir -p "$(dirname "$ENV_FILE")"
cat > "$ENV_FILE" <<EOF
POSTGRES_PASSWORD=$postgres_password
XUANZHI_API_TOKEN=$api_token
XUANZHI_CORS_ORIGIN=*

XUANZHI_DEVICE_NAME=$device_name
XUANZHI_DEVICE_ID=$device_id
XUANZHI_PUBLIC_BASE_URL=$public_base_url
XUANZHI_DEPLOYMENT_MODE=server

OPENCLAW_WS_URL=
OPENCLAW_PASSWORD=
OPENCLAW_AUTO_START=false
OPENCLAW_REQUEST_TIMEOUT=30000

XUANZHI_MODEL_PROVIDER_TYPE=openai-compatible
XUANZHI_MODEL_BASE_URL=http://host.docker.internal:8000/v1
XUANZHI_MODEL_NAME=
XUANZHI_MODEL_API_KEY=EMPTY

XUANZHI_RUNTIME_CONTAINERS=true
XUANZHI_RUNTIME_DEFAULT=sidecar
XUANZHI_AGENT_PROVISION_ON_REGISTER=true
XUANZHI_AGENT_START_ON_REGISTER=true
XUANZHI_AGENT_SIDECAR_URL=
XUANZHI_SIDECAR_REQUEST_TIMEOUT=30000

OPENCLAW_SIDECAR_TOKEN=xuanzhi-sidecar-dev-token
EOF

print_header "Created env file"
echo "$ENV_FILE"
echo
echo "Review and edit the model settings before first production use:"
echo "  XUANZHI_MODEL_BASE_URL"
echo "  XUANZHI_MODEL_NAME"
echo "  XUANZHI_MODEL_API_KEY"
