#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

base_url="${XUANZHI_SMOKE_BASE_URL:-http://127.0.0.1:8080}"
login_file=/tmp/xuanzhi-hostruntime-login.json
templates_file=/tmp/xuanzhi-hostruntime-templates.json
runtime_file=/tmp/xuanzhi-hostruntime-runtime.json
container_file=/tmp/xuanzhi-hostruntime-container.json

rm -f "$login_file" "$templates_file" "$runtime_file" "$container_file"

echo "== Register runtime smoke user =="
username="rt_$(date +%s)_$$"
password="dev-password"
curl -fsS \
  -H 'content-type: application/json' \
  -d "{\"username\":\"$username\",\"name\":\"$username\",\"password\":\"$password\"}" \
  "$base_url/api/auth/register" >"$login_file"

token="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).token)" "$login_file")"
agent_id="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).agent.id)" "$login_file")"
echo "user=$username"
echo "agent=$agent_id"

echo
echo "== Agent templates =="
curl -fsS \
  -H "authorization: Bearer $token" \
  "$base_url/api/agent-templates" >"$templates_file"
cat "$templates_file"
echo

node - <<'NODE' "$templates_file"
const fs = require('fs');
const templates = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const openclaw = templates.find((template) => template.id === 'openclaw-standard');
if (!openclaw) throw new Error('openclaw-standard template is missing');
if (openclaw.image !== 'xuanzhi/agent-openclaw:2026.6.10-baseline') {
  throw new Error(`Unexpected template image: ${openclaw.image}`);
}
NODE

echo
echo "== Agent runtime =="
curl -fsS \
  -H "authorization: Bearer $token" \
  "$base_url/api/agents/$agent_id/runtime" >"$runtime_file"
cat "$runtime_file"
echo

node - <<'NODE' "$runtime_file"
const fs = require('fs');
const runtime = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (runtime.mode !== 'sidecar') {
  throw new Error(`Expected runtime mode sidecar, got ${runtime.mode}`);
}
if (runtime.runtimeType !== 'sidecar') {
  throw new Error(`Expected agent runtimeType sidecar, got ${runtime.runtimeType}`);
}
if (runtime.templateId !== 'openclaw-standard') {
  throw new Error(`Expected templateId openclaw-standard, got ${runtime.templateId}`);
}
if (!runtime.sidecar?.ok) {
  throw new Error(`Sidecar status is not ok: ${JSON.stringify(runtime.sidecar)}`);
}
NODE

echo
echo "== Agent container status API =="
curl -fsS \
  -H "authorization: Bearer $token" \
  "$base_url/api/agents/$agent_id/container" >"$container_file"
cat "$container_file"
echo

echo "host runtime api smoke ok"
