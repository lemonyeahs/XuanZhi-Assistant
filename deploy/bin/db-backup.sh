#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

backup_dir="${1:-$REPO_ROOT/.run/db-backups}"
mkdir -p "$backup_dir"
backup_file="$backup_dir/xuanzhi-$(date +%Y%m%d-%H%M%S).sql"

print_header "Backup PostgreSQL"
compose exec -T postgres pg_dump -U xuanzhi -d xuanzhi > "$backup_file"
echo "$backup_file"
