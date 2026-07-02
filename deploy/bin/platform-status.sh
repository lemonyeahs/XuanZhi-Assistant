#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

print_header "Compose services"
compose ps

print_header "All relevant containers"
docker ps -a \
  --filter "name=xuanzhi-platform" \
  --filter "name=xuanzhi-agent" \
  --filter "name=vllm-qwen" \
  --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'

print_header "Restart policy"
docker ps -a \
  --filter "name=xuanzhi-platform" \
  --filter "name=xuanzhi-agent" \
  --filter "name=vllm-qwen" \
  --format '{{.Names}}' |
while read -r name; do
  [[ -z "$name" ]] && continue
  docker inspect "$name" --format '{{.Name}} restart={{.HostConfig.RestartPolicy.Name}} status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{end}}'
done

print_header "Live stats"
docker stats --no-stream \
  --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.PIDs}}' \
  $(docker ps --filter "name=xuanzhi-platform" --filter "name=xuanzhi-agent" --filter "name=vllm-qwen" --format '{{.Names}}')
