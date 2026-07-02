#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

print_header "Sidecar runtime smoke"
bash "$REPO_ROOT/deploy/smoke-runtime-sidecar-stream.sh"

print_header "Host runtime API smoke"
bash "$REPO_ROOT/deploy/smoke-host-runtime-api.sh"

print_header "OpenClaw sidecar chat smoke"
bash "$REPO_ROOT/deploy/smoke-openclaw-sidecar-chat.sh"
