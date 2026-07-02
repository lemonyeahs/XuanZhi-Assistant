#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

base_url="${XUANZHI_SMOKE_BASE_URL:-http://127.0.0.1:8080}"
compose_file="${XUANZHI_COMPOSE_FILE:-deploy/docker-compose.server.yml}"
env_file="${XUANZHI_ENV_FILE:-deploy/.env.server}"

echo "== Device discovery =="
device_json="$(curl -fsS "$base_url/.well-known/xuanzhi-device")"
echo "$device_json"

node - <<'NODE' "$device_json"
const device = JSON.parse(process.argv[2]);
if (device.runtime?.mode !== 'sidecar') {
  throw new Error(`Expected runtime.mode=sidecar, got ${device.runtime?.mode}`);
}
if (device.runtime?.sidecarUrl !== 'http://openclaw-sidecar:8787') {
  throw new Error(`Unexpected sidecarUrl: ${device.runtime?.sidecarUrl}`);
}
if (device.gateway?.enabled !== false) {
  throw new Error('Legacy Gateway must not be advertised as enabled in sidecar mode');
}
NODE

echo
echo "== Compose services =="
docker compose --env-file "$env_file" -f "$compose_file" ps

echo
echo "== Sidecar health =="
docker compose --env-file "$env_file" -f "$compose_file" exec -T openclaw-sidecar \
  sh -lc 'curl -fsS http://127.0.0.1:8787/health'
echo

echo "sidecar runtime smoke ok"
