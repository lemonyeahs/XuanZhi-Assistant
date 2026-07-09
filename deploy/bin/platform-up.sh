#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

BUILD_FLAG=()
PULL_FLAG=()

for arg in "$@"; do
  case "$arg" in
    --build) BUILD_FLAG=(--build) ;;
    --pull) PULL_FLAG=(--pull always) ;;
    -h|--help)
      cat <<EOF
Usage: deploy/bin/platform-up.sh [--build] [--pull]

Start the XuanZhi platform compose stack.
EOF
      exit 0
      ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

print_header "Starting platform"
UP_ARGS=(up -d)
if [[ ${#BUILD_FLAG[@]} -gt 0 ]]; then
  UP_ARGS+=("${BUILD_FLAG[@]}")
fi
if [[ ${#PULL_FLAG[@]} -gt 0 ]]; then
  UP_ARGS+=("${PULL_FLAG[@]}")
fi
compose "${UP_ARGS[@]}"

print_header "Status"
compose ps
