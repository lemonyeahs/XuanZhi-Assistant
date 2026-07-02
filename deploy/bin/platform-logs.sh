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
  vllm-qwen|xuanzhi-agent-*)
    docker logs -f "$SERVICE" "$@"
    ;;
  *)
    cat >&2 <<EOF
Unknown service/container: $SERVICE

Known compose services:
  nginx web api postgres redis openclaw-sidecar

For dynamic Agent containers, pass the full container name:
  xuanzhi-agent-agent_<agentId>
EOF
    exit 1
    ;;
esac
