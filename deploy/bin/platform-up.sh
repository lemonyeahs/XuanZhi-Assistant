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
compose up -d "${BUILD_FLAG[@]}" "${PULL_FLAG[@]}"

print_header "Status"
compose ps
