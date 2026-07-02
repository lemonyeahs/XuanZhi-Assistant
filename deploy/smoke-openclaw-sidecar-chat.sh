#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

base_url="${XUANZHI_SMOKE_BASE_URL:-http://127.0.0.1:8080}"
login_file=/tmp/xuanzhi-chat-login.json
task_file=/tmp/xuanzhi-chat-task.json
messages_file=/tmp/xuanzhi-chat-messages.json

rm -f "$login_file" "$task_file" "$messages_file"

username="smoke_$(date +%s%N)"
password="dev-password"

echo "== Register smoke user =="
curl -fsS \
  -H 'content-type: application/json' \
  -d "{\"username\":\"$username\",\"name\":\"$username\",\"password\":\"$password\"}" \
  "$base_url/api/auth/register" >"$login_file"

token="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).token)" "$login_file")"
agent_id="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).agent.id)" "$login_file")"
echo "user=$username"
echo "agent=$agent_id"

echo
echo "== Create task =="
curl -fsS \
  -H "authorization: Bearer $token" \
  -H 'content-type: application/json' \
  -d "{\"agentId\":\"$agent_id\",\"title\":\"Compose sidecar smoke\",\"userInput\":\"hello\",\"intent\":\"general\"}" \
  "$base_url/api/tasks" >"$task_file"

task_id="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).id)" "$task_file")"
echo "task=$task_id"

echo
echo "== Send message =="
curl -fsS \
  -H "authorization: Bearer $token" \
  -H 'content-type: application/json' \
  -d '{"content":"请只回复：openclaw docker ok"}' \
  "$base_url/api/tasks/$task_id/messages" >/dev/null

for _ in $(seq 1 30); do
  sleep 1
  curl -fsS \
    -H "authorization: Bearer $token" \
    "$base_url/api/tasks/$task_id/messages" >"$messages_file"
  if node -e "const m=JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')); process.exit(m.some(x=>x.role==='assistant') ? 0 : 1)" "$messages_file"; then
    break
  fi
done

node - <<'NODE' "$messages_file"
const fs = require('fs');
const messages = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const assistant = messages.find((message) => message.role === 'assistant');
console.log(JSON.stringify(messages.map((message) => ({
  role: message.role,
  status: message.status,
  content: message.content,
  planSteps: message.planSteps?.length ?? 0,
  toolCalls: message.toolCalls?.length ?? 0,
})), null, 2));
if (!assistant || !/openclaw docker ok/i.test(assistant.content)) {
  throw new Error('Assistant smoke response did not contain "openclaw docker ok"');
}
if (!assistant.planSteps?.length && !assistant.toolCalls?.length) {
  throw new Error('Assistant smoke response did not include visible execution steps');
}
NODE

echo
echo "sidecar chat smoke ok"
