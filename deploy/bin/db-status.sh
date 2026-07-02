#!/usr/bin/env bash
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

require_env_file

print_header "PostgreSQL health"
compose exec -T postgres pg_isready -U xuanzhi -d xuanzhi

print_header "Tables"
compose exec -T postgres psql -U xuanzhi -d xuanzhi -c "\dt"

print_header "Core counts"
compose exec -T postgres psql -U xuanzhi -d xuanzhi -c "
select 'users' as table_name, count(*) from users
union all select 'agent_templates', count(*) from agent_templates
union all select 'host_nodes', count(*) from host_nodes
union all select 'agents', count(*) from agents
union all select 'agent_runtime_instances', count(*) from agent_runtime_instances
union all select 'tasks', count(*) from tasks
union all select 'messages', count(*) from messages
order by table_name;"
