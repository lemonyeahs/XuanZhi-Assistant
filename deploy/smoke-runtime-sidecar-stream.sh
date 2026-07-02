#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

compose_file="${XUANZHI_COMPOSE_FILE:-deploy/docker-compose.server.yml}"
env_file="${XUANZHI_ENV_FILE:-deploy/.env.server}"
service="${XUANZHI_SIDECAR_SERVICE:-openclaw-sidecar}"
message="${XUANZHI_SMOKE_MESSAGE:-Please only reply: runtime stream ok}"

echo "== Sidecar health =="
docker compose --env-file "$env_file" -f "$compose_file" exec -T "$service" \
  curl -fsS http://127.0.0.1:8787/health

echo
echo "== Sidecar status =="
docker compose --env-file "$env_file" -f "$compose_file" exec -T "$service" \
  curl -fsS http://127.0.0.1:8787/agent/status

echo
echo "== Sidecar stream =="
stream_file=/tmp/xuanzhi-runtime-stream-smoke.jsonl
docker compose --env-file "$env_file" -f "$compose_file" exec -T -e XUANZHI_SMOKE_MESSAGE="$message" "$service" sh -lc \
  'node -e "process.stdout.write(JSON.stringify({ message: process.env.XUANZHI_SMOKE_MESSAGE }))" | timeout 90s curl -N -fsS -X POST http://127.0.0.1:8787/agent/chat/stream -H "content-type: application/json" --data-binary @-' \
  >"$stream_file"

cat "$stream_file"

node - <<'NODE' "$stream_file"
const fs = require('fs');
const lines = fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/).filter(Boolean);
if (!lines.length) throw new Error('stream produced no events');
const events = lines.map((line) => JSON.parse(line));
if (!events.some((event) => event.type === 'status')) {
  throw new Error('stream did not include a status event');
}
if (!events.some((event) => event.type === 'delta' || event.type === 'final')) {
  throw new Error('stream did not include a delta or final event');
}
const final = events.find((event) => event.type === 'final');
if (!final) throw new Error('stream did not include final event');
if (final.ok !== true) throw new Error(`final event not ok: ${JSON.stringify(final)}`);
NODE

echo
echo "runtime sidecar stream smoke ok"
