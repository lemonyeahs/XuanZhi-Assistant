#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

TARGET="${1:-}"
if [[ -z "$TARGET" ]]; then
  cat >&2 <<EOF
Usage: deploy/bin/agent-inspect.sh <agentId|containerName>

Examples:
  deploy/bin/agent-inspect.sh agent_abc
  deploy/bin/agent-inspect.sh ${AGENT_CONTAINER_PREFIX}agent_abc
EOF
  exit 1
fi

if [[ "$TARGET" == "$AGENT_CONTAINER_PREFIX"* ]]; then
  CONTAINER="$TARGET"
else
  CONTAINER="$AGENT_CONTAINER_PREFIX$TARGET"
fi

print_header "Container"
docker inspect "$CONTAINER" --format $'name={{.Name}}\nid={{.Id}}\nimage={{.Config.Image}}\nstatus={{.State.Status}}\nhealth={{if .State.Health}}{{.State.Health.Status}}{{end}}\nrestart={{.HostConfig.RestartPolicy.Name}}\nmemory={{.HostConfig.Memory}}\nnanoCpus={{.HostConfig.NanoCpus}}\npidsLimit={{.HostConfig.PidsLimit}}'

print_header "Mounts"
docker inspect "$CONTAINER" --format '{{range .Mounts}}{{.Name}} {{.Source}} -> {{.Destination}}{{println}}{{end}}'

print_header "Workspace files"
docker exec "$CONTAINER" sh -lc 'find /workspace -maxdepth 2 -type f -print | sort | head -80'
