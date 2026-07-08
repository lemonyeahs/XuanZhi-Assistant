#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="${XUANZHI_ENV_FILE:-$REPO_ROOT/deploy/.env.server}"
COMPOSE_FILE="$REPO_ROOT/deploy/docker-compose.server.yml"
PROJECT_NAME="${XUANZHI_COMPOSE_PROJECT_NAME:-xuanzhi-platform}"
AGENT_CONTAINER_PREFIX="${XUANZHI_AGENT_CONTAINER_PREFIX:-xuanzhi-agent-}"
AGENT_VOLUME_PREFIX="${XUANZHI_AGENT_VOLUME_PREFIX:-xuanzhi-agent-workspace-}"
AGENT_NETWORK_NAME="${XUANZHI_AGENT_NETWORK_NAME:-xuanzhi-agent-net}"
AGENT_TEMPLATE_ID="${XUANZHI_AGENT_TEMPLATE_ID:-openclaw-standard}"
AGENT_IMAGE="${XUANZHI_AGENT_IMAGE:-xuanzhi/agent-openclaw:2026.6.10-baseline}"
AGENT_DOCKERFILE="${XUANZHI_AGENT_DOCKERFILE:-$REPO_ROOT/templates/agents/openclaw/Dockerfile}"
EXTERNAL_MODEL_CONTAINER="${XUANZHI_EXTERNAL_MODEL_CONTAINER:-}"

compose() {
  docker compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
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

compose_container_name() {
  local service="$1"
  local id
  id="$(compose ps -q "$service" 2>/dev/null | head -n 1 || true)"
  if [[ -z "$id" ]]; then
    return 1
  fi
  docker inspect "$id" --format '{{.Name}}' | sed 's#^/##'
}

list_relevant_container_names() {
  {
    docker ps -a --filter "label=com.docker.compose.project=$PROJECT_NAME" --format '{{.Names}}'
    docker ps -a --filter "name=$AGENT_CONTAINER_PREFIX" --format '{{.Names}}'
    if [[ -n "$EXTERNAL_MODEL_CONTAINER" ]]; then
      docker ps -a --filter "name=$EXTERNAL_MODEL_CONTAINER" --format '{{.Names}}'
    fi
  } | awk 'NF' | sort -u
}

print_effective_config() {
  print_header "Effective deployment config"
  cat <<EOF
repo: $REPO_ROOT
env: $ENV_FILE
compose: $COMPOSE_FILE
project: $PROJECT_NAME
agent container prefix: $AGENT_CONTAINER_PREFIX
agent volume prefix: $AGENT_VOLUME_PREFIX
agent network: $AGENT_NETWORK_NAME
agent image: $AGENT_IMAGE
external model container: ${EXTERNAL_MODEL_CONTAINER:-<not configured>}
EOF
}
