#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

if [[ "${1:-}" == "--volumes" ]]; then
  cat >&2 <<EOF
Refusing to delete volumes from this helper.

Volume deletion removes database/API/Redis data. If you really need it,
run docker compose down -v manually after taking a backup.
EOF
  exit 2
fi

print_header "Stopping platform"
compose down
