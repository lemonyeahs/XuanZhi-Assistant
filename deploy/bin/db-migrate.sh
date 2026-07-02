#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

print_header "Applying database migrations"
for file in "$REPO_ROOT"/deploy/db/migrations/*.sql; do
  version="$(basename "$file")"
  print_header "$version"
  if compose exec -T postgres psql -U xuanzhi -d xuanzhi -tAc "select 1 from schema_migrations where version = '$version'" 2>/dev/null | grep -q 1; then
    echo "already applied"
    continue
  fi
  compose exec -T postgres psql -U xuanzhi -d xuanzhi -v ON_ERROR_STOP=1 < "$file"
  compose exec -T postgres psql -U xuanzhi -d xuanzhi -v ON_ERROR_STOP=1 -c "insert into schema_migrations(version) values ('$version') on conflict do nothing;"
done

print_header "Migrations"
compose exec -T postgres psql -U xuanzhi -d xuanzhi -c "select version, applied_at from schema_migrations order by version;"
