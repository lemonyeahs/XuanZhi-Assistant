#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

print_effective_config

print_header "Compose services"
compose ps

print_header "All relevant containers"
names="$(list_relevant_container_names)"
if [[ -n "$names" ]]; then
  while read -r name; do
    [[ -z "$name" ]] && continue
    docker ps -a --filter "name=^/${name}$" --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
  done <<< "$names"
else
  echo "No matching containers."
fi

print_header "Restart policy"
while read -r name; do
  [[ -z "$name" ]] && continue
  docker inspect "$name" --format '{{.Name}} restart={{.HostConfig.RestartPolicy.Name}} status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{end}}'
done <<< "$names"

print_header "Live stats"
running_names=()
while read -r name; do
  [[ -z "$name" ]] && continue
  running="$(docker inspect "$name" --format '{{.State.Running}}' 2>/dev/null || echo false)"
  if [[ "$running" == "true" ]]; then
    running_names+=("$name")
  fi
done <<< "$names"

if [[ ${#running_names[@]} -gt 0 ]]; then
  docker stats --no-stream \
    --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.PIDs}}' \
    "${running_names[@]}"
else
  echo "No running matching containers."
fi
