#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

print_header "Agent containers"
docker ps -a \
  --filter "name=xuanzhi-agent-" \
  --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'

print_header "Agent volumes"
docker volume ls --format '{{.Name}}' | grep '^xuanzhi-agent-workspace-' || true
