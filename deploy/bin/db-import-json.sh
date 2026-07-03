#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

accounts="$tmp_dir/accounts.json"
agents="$tmp_dir/agents.json"
api_container="$(compose_container_name api)"

docker exec "$api_container" sh -lc 'cat /data/.xuanzhi/accounts.json 2>/dev/null || echo "{\"version\":1,\"users\":[]}"' > "$accounts"
docker exec "$api_container" sh -lc 'cat /data/.xuanzhi/agents.json 2>/dev/null || echo "{\"version\":1,\"agents\":[]}"' > "$agents"

print_header "Import JSON account/agent records into PostgreSQL"
node "$REPO_ROOT/deploy/db/json-to-sql.mjs" "$accounts" "$agents" \
  | compose exec -T postgres psql -U xuanzhi -d xuanzhi -v ON_ERROR_STOP=1

print_header "Imported counts"
"$SCRIPT_DIR/db-status.sh" | sed -n '/== Core counts ==/,$p'
