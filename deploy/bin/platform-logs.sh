#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

SERVICE="${1:-api}"
shift || true

case "$SERVICE" in
  nginx|web|api|postgres|redis|openclaw-sidecar)
    compose logs -f "$SERVICE" "$@"
    ;;
  "$EXTERNAL_MODEL_CONTAINER")
    if [[ -z "$EXTERNAL_MODEL_CONTAINER" ]]; then
      echo "External model container is not configured. Set XUANZHI_EXTERNAL_MODEL_CONTAINER if needed." >&2
      exit 1
    fi
    docker logs -f "$SERVICE" "$@"
    ;;
  "$AGENT_CONTAINER_PREFIX"*)
    docker logs -f "$SERVICE" "$@"
    ;;
  *)
    cat >&2 <<EOF
Unknown service/container: $SERVICE

Known compose services:
  nginx web api postgres redis openclaw-sidecar

For dynamic Agent containers, pass the full container name:
  ${AGENT_CONTAINER_PREFIX}agent_<agentId>

For an external model container, set:
  XUANZHI_EXTERNAL_MODEL_CONTAINER=<container-name>
EOF
    exit 1
    ;;
esac
