#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${XUANZHI_ENV_FILE:-$REPO_ROOT/deploy/.env.server}"
COMPOSE_FILE="$REPO_ROOT/deploy/docker-compose.server.yml"
PROJECT_NAME="xuanzhi-platform"

compose() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

require_env_file() {
  if [[ ! -f "$ENV_FILE" ]]; then
    cat >&2 <<EOF
Missing env file: $ENV_FILE

Create it first:
  cp deploy/.env.server.example deploy/.env.server

Then edit at least:
  XUANZHI_API_TOKEN
  POSTGRES_PASSWORD
  XUANZHI_PUBLIC_BASE_URL
EOF
    exit 1
  fi
}

print_header() {
  printf '\n== %s ==\n' "$1"
}
