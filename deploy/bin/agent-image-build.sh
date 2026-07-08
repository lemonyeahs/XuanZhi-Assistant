#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

PULL_FLAG=()
NO_CACHE_FLAG=()

for arg in "$@"; do
  case "$arg" in
    --pull) PULL_FLAG=(--pull) ;;
    --no-cache) NO_CACHE_FLAG=(--no-cache) ;;
    -h|--help)
      cat <<EOF
Usage: deploy/bin/agent-image-build.sh [--pull] [--no-cache]

Build the Agent runtime image used by per-Agent containers.

Environment overrides:
  XUANZHI_AGENT_IMAGE
  XUANZHI_AGENT_DOCKERFILE
EOF
      exit 0
      ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

print_header "Building Agent image"
cat <<EOF
image: $AGENT_IMAGE
dockerfile: $AGENT_DOCKERFILE
context: $REPO_ROOT
EOF

docker build \
  "${PULL_FLAG[@]}" \
  "${NO_CACHE_FLAG[@]}" \
  -f "$AGENT_DOCKERFILE" \
  -t "$AGENT_IMAGE" \
  "$REPO_ROOT"
