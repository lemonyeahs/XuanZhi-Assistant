#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

BUILD_IMAGE=true
ALL=false
DRY_RUN=false
START_MODE="previous"
TARGETS=()

usage() {
  cat <<EOF
Usage:
  deploy/bin/agent-rebuild.sh --all [--skip-build] [--start|--no-start] [--dry-run]
  deploy/bin/agent-rebuild.sh <agentId|containerName>... [--skip-build] [--start|--no-start] [--dry-run]

Rebuild per-Agent runtime containers with the current Agent image while
preserving each Agent workspace volume.

Defaults:
  - Builds $AGENT_IMAGE first.
  - Recreates containers with the same name and /workspace volume.
  - Restores the previous running/stopped state.

Options:
  --all         Rebuild every managed Agent container.
  --skip-build  Do not build the Agent image before recreating containers.
  --start       Start rebuilt containers even if they were previously stopped.
  --no-start    Leave rebuilt containers stopped.
  --dry-run     Print the planned actions without changing containers.
EOF
}

for arg in "$@"; do
  case "$arg" in
    --all) ALL=true ;;
    --skip-build) BUILD_IMAGE=false ;;
    --start) START_MODE="always" ;;
    --no-start) START_MODE="never" ;;
    --dry-run) DRY_RUN=true ;;
    -h|--help) usage; exit 0 ;;
    --*) echo "Unknown argument: $arg" >&2; exit 1 ;;
    *) TARGETS+=("$arg") ;;
  esac
done

if [[ "$ALL" == "true" && ${#TARGETS[@]} -gt 0 ]]; then
  echo "Use either --all or explicit Agent targets, not both." >&2
  exit 1
fi

if [[ "$ALL" == "false" && ${#TARGETS[@]} -eq 0 ]]; then
  usage >&2
  exit 1
fi

container_name_for_target() {
  local target="$1"
  if [[ "$target" == "$AGENT_CONTAINER_PREFIX"* ]]; then
    printf '%s\n' "$target"
  else
    printf '%s%s\n' "$AGENT_CONTAINER_PREFIX" "$target"
  fi
}

list_agent_containers() {
  docker ps -a --filter "name=$AGENT_CONTAINER_PREFIX" --format '{{.Names}}' \
    | awk -v prefix="$AGENT_CONTAINER_PREFIX" 'index($0, prefix) == 1' \
    | sort
}

inspect_value() {
  local container="$1"
  local template="$2"
  docker inspect "$container" --format "$template"
}

container_workspace_mount() {
  inspect_value "$1" '{{range .Mounts}}{{if eq .Destination "/workspace"}}{{if .Name}}{{.Name}}{{else}}{{.Source}}{{end}}{{end}}{{end}}'
}

container_env_file() {
  local container="$1"
  local env_file="$2"
  docker inspect "$container" --format '{{range .Config.Env}}{{println .}}{{end}}' \
    | awk -F= '
      $1 ~ /^(XUANZHI_AGENT_ID|XUANZHI_TEMPLATE_ID|MODEL_PROVIDER|MODEL_BASE_URL|MODEL_NAME|MODEL_API_KEY|OPENCLAW_GATEWAY_TOKEN|OPENCLAW_GATEWAY_HOST|OPENCLAW_GATEWAY_PORT|SIDECAR_HOST|SIDECAR_PORT)$/ {
        print
      }
    ' > "$env_file"
}

container_networks() {
  inspect_value "$1" '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' | awk 'NF'
}

primary_network_from() {
  local network
  for network in "$@"; do
    if [[ "$network" == "$AGENT_NETWORK_NAME" ]]; then
      printf '%s\n' "$network"
      return
    fi
  done
  printf '%s\n' "${1:-$AGENT_NETWORK_NAME}"
}

cpu_value_from_nano() {
  local nano_cpus="$1"
  awk -v nano="$nano_cpus" 'BEGIN { printf "%.3f", nano / 1000000000 }'
}

wait_for_container_ready() {
  local container="$1"
  local running
  local health
  for _ in $(seq 1 45); do
    running="$(inspect_value "$container" '{{.State.Running}}' 2>/dev/null || echo false)"
    health="$(inspect_value "$container" '{{if .State.Health}}{{.State.Health.Status}}{{end}}' 2>/dev/null || true)"
    if [[ "$running" == "true" && ( -z "$health" || "$health" == "healthy" ) ]]; then
      return 0
    fi
    sleep 2
  done

  docker logs --tail 80 "$container" >&2 || true
  echo "Container did not become ready: $container" >&2
  return 1
}

rebuild_container() {
  local container="$1"
  local exists
  exists="$(docker inspect "$container" >/dev/null 2>&1 && echo true || echo false)"
  if [[ "$exists" != "true" ]]; then
    echo "Missing Agent container: $container" >&2
    return 1
  fi

  local was_running image_before restart_policy memory nano_cpus pids_limit workspace_mount
  was_running="$(inspect_value "$container" '{{.State.Running}}')"
  image_before="$(inspect_value "$container" '{{.Config.Image}}')"
  restart_policy="$(inspect_value "$container" '{{.HostConfig.RestartPolicy.Name}}')"
  memory="$(inspect_value "$container" '{{.HostConfig.Memory}}')"
  nano_cpus="$(inspect_value "$container" '{{.HostConfig.NanoCpus}}')"
  pids_limit="$(inspect_value "$container" '{{.HostConfig.PidsLimit}}')"
  workspace_mount="$(container_workspace_mount "$container")"
  restart_policy="${restart_policy:-no}"

  if [[ -z "$workspace_mount" ]]; then
    echo "Refusing to rebuild $container: no /workspace mount found." >&2
    return 1
  fi

  mapfile -t networks < <(container_networks "$container")
  if [[ ${#networks[@]} -eq 0 ]]; then
    networks=("$AGENT_NETWORK_NAME")
  fi
  local primary_network
  primary_network="$(primary_network_from "${networks[@]}")"

  print_header "Agent rebuild: $container"
  cat <<EOF
old image: $image_before
new image: $AGENT_IMAGE
workspace: $workspace_mount:/workspace
network: $primary_network
restart: $restart_policy
was running: $was_running
start mode: $START_MODE
EOF

  if [[ "$DRY_RUN" == "true" ]]; then
    return 0
  fi

  docker network inspect "$primary_network" >/dev/null 2>&1 || docker network create "$primary_network" >/dev/null

  local env_file
  env_file="$(mktemp)"
  container_env_file "$container" "$env_file"

  local should_start=false
  case "$START_MODE" in
    always) should_start=true ;;
    previous) [[ "$was_running" == "true" ]] && should_start=true ;;
    never) should_start=false ;;
  esac

  local backup_container="${container}-rebuild-backup-$(date +%Y%m%d%H%M%S)"
  if [[ "$was_running" == "true" ]]; then
    docker stop "$container" >/dev/null
  fi
  docker rename "$container" "$backup_container" >/dev/null

  create_args=(
    create
    --name "$container"
    --network "$primary_network"
    --restart "$restart_policy"
    --add-host host.docker.internal:host-gateway
    -v "$workspace_mount:/workspace"
    --env-file "$env_file"
  )

  if [[ "$memory" =~ ^[0-9]+$ && "$memory" -gt 0 ]]; then
    create_args+=(--memory "$memory")
  fi
  if [[ "$nano_cpus" =~ ^[0-9]+$ && "$nano_cpus" -gt 0 ]]; then
    create_args+=(--cpus "$(cpu_value_from_nano "$nano_cpus")")
  fi
  if [[ "$pids_limit" =~ ^[0-9]+$ && "$pids_limit" -gt 0 ]]; then
    create_args+=(--pids-limit "$pids_limit")
  fi

  create_args+=("$AGENT_IMAGE")
  local new_created=false
  local rebuild_ok=true
  if docker "${create_args[@]}" >/dev/null; then
    new_created=true
  else
    rebuild_ok=false
  fi

  if [[ "$rebuild_ok" == "true" && ${#networks[@]} -gt 0 ]]; then
    for network in "${networks[@]}"; do
      [[ -z "$network" ]] && continue
      [[ "$network" == "$primary_network" ]] && continue
      if ! docker network connect "$network" "$container" >/dev/null; then
        rebuild_ok=false
        break
      fi
    done
  fi

  if [[ "$rebuild_ok" == "true" && "$should_start" == "true" ]]; then
    if ! docker start "$container" >/dev/null; then
      rebuild_ok=false
    elif ! wait_for_container_ready "$container"; then
      rebuild_ok=false
    fi
  fi

  rm -f "$env_file"

  if [[ "$rebuild_ok" == "true" ]]; then
    docker rm "$backup_container" >/dev/null
    return 0
  fi

  echo "Rebuild failed for $container; restoring previous container." >&2
  if [[ "$new_created" == "true" ]]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
  docker rename "$backup_container" "$container" >/dev/null
  if [[ "$was_running" == "true" ]]; then
    docker start "$container" >/dev/null || true
  fi
  return 1
}

if [[ "$ALL" == "true" ]]; then
  mapfile -t TARGETS < <(list_agent_containers)
  if [[ ${#TARGETS[@]} -eq 0 ]]; then
    echo "No managed Agent containers found."
    exit 0
  fi
else
  normalized=()
  for target in "${TARGETS[@]}"; do
    normalized+=("$(container_name_for_target "$target")")
  done
  TARGETS=("${normalized[@]}")
fi

if [[ "$BUILD_IMAGE" == "true" ]]; then
  if [[ "$DRY_RUN" == "true" ]]; then
    print_header "Would build Agent image"
    echo "$AGENT_IMAGE"
  else
    bash "$SCRIPT_DIR/agent-image-build.sh"
  fi
fi

for container in "${TARGETS[@]}"; do
  rebuild_container "$container"
done

print_header "Agent containers"
docker ps -a --filter "name=$AGENT_CONTAINER_PREFIX" --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
