#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

print_header "Enable Docker service on boot"
if command -v systemctl >/dev/null 2>&1; then
  if sudo -n true 2>/dev/null; then
    sudo systemctl enable docker
    sudo systemctl enable containerd || true
  else
    echo "sudo password is required; skip systemd enable."
    echo "Run manually if needed: sudo systemctl enable docker containerd"
  fi
else
  echo "systemctl not available; skip Docker service enable."
fi

print_header "Apply container restart policy"
containers=()
while read -r name; do
  [[ -n "$name" ]] && containers+=("$name")
done < <(
  docker ps -a \
    --filter "name=xuanzhi-platform" \
    --filter "name=xuanzhi-agent" \
    --filter "name=vllm-qwen" \
    --format '{{.Names}}'
)

if [[ ${#containers[@]} -gt 0 ]]; then
  docker update --restart unless-stopped "${containers[@]}"
fi

print_header "Restart policy"
"$SCRIPT_DIR/platform-status.sh" | sed -n '/== Restart policy ==/,$p'
