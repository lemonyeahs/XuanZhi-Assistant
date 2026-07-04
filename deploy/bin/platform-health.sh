#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

API_URL="${XUANZHI_HEALTH_URL:-http://127.0.0.1:8080/api/health}"

print_effective_config

print_header "Compose services"
compose ps

print_header "API health"
if command -v curl >/dev/null 2>&1; then
  curl --fail-with-body --show-error --silent "$API_URL"
  printf '\n'
else
  echo "curl is required for API health checks."
  exit 1
fi

print_header "Container health"
unhealthy=0
while read -r name; do
  [[ -z "$name" ]] && continue
  state="$(docker inspect "$name" --format '{{.State.Status}}' 2>/dev/null || echo missing)"
  health="$(docker inspect "$name" --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' 2>/dev/null || echo missing)"
  printf '%s state=%s health=%s\n' "$name" "$state" "$health"
  if [[ "$state" != "running" ]]; then
    unhealthy=1
  fi
  if [[ "$health" != "none" && "$health" != "healthy" ]]; then
    unhealthy=1
  fi
done <<< "$(list_relevant_container_names)"

if [[ "$unhealthy" -ne 0 ]]; then
  echo "One or more containers are not healthy."
  exit 1
fi
