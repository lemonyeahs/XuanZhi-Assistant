#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

print_header "Host runtime API smoke"
bash "$REPO_ROOT/deploy/smoke-host-runtime-api.sh"
