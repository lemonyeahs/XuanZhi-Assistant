#!/usr/bin/env sh
set -eu

mkdir -p "$OPENCLAW_HOME" "$HOME/workspace"

exec openclaw gateway --host 0.0.0.0 --port "$OPENCLAW_GATEWAY_PORT"

