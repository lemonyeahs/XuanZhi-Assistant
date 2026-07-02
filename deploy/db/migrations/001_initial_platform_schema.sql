-- XuanZhi platform baseline schema.
-- Safe to run repeatedly through deploy/bin/db-migrate.sh.

create table if not exists schema_migrations (
  version text primary key,
  applied_at timestamptz not null default now()
);

create table if not exists users (
  id text primary key,
  username text not null unique,
  name text not null,
  email text,
  role text not null check (role in ('user', 'admin')),
  password_hash text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create table if not exists auth_sessions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null,
  expires_at timestamptz
);

create table if not exists agent_templates (
  id text primary key,
  name text not null,
  runtime_type text not null,
  image text not null,
  image_pull_policy text not null default 'if-not-present',
  sidecar_port integer not null default 8787,
  capabilities jsonb not null default '[]'::jsonb,
  resource_policy jsonb not null default '{}'::jsonb,
  model_policy jsonb not null default '{}'::jsonb,
  network_policy jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into agent_templates (
  id,
  name,
  runtime_type,
  image,
  image_pull_policy,
  sidecar_port,
  capabilities,
  resource_policy,
  model_policy,
  network_policy
) values (
  'openclaw-standard',
  'OpenClaw Standard',
  'openclaw',
  'xuanzhi/agent-openclaw:2026.6.10-baseline',
  'if-not-present',
  8787,
  '["chat","sessions","files","skills"]'::jsonb,
  '{"memoryBytes":4294967296,"nanoCpus":2000000000,"pidsLimit":512}'::jsonb,
  '{}'::jsonb,
  '{"networkName":"xuanzhi-agent-net","extraHosts":["host.docker.internal:host-gateway"]}'::jsonb
) on conflict (id) do update set
  name = excluded.name,
  runtime_type = excluded.runtime_type,
  image = excluded.image,
  image_pull_policy = excluded.image_pull_policy,
  sidecar_port = excluded.sidecar_port,
  capabilities = excluded.capabilities,
  resource_policy = excluded.resource_policy,
  model_policy = excluded.model_policy,
  network_policy = excluded.network_policy,
  updated_at = now();

create table if not exists host_nodes (
  id text primary key,
  name text not null,
  kind text not null default 'docker-host',
  status text not null default 'unknown' check (status in ('unknown', 'online', 'degraded', 'offline')),
  capabilities jsonb not null default '{}'::jsonb,
  labels jsonb not null default '{}'::jsonb,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into host_nodes (id, name, kind, status, capabilities, labels)
values (
  'local',
  'Local Docker Host',
  'docker-host',
  'unknown',
  '{"runtime":"docker","scope":"single-host"}'::jsonb,
  '{}'::jsonb
) on conflict (id) do update set
  name = excluded.name,
  kind = excluded.kind,
  capabilities = excluded.capabilities,
  labels = excluded.labels,
  updated_at = now();

create table if not exists agents (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  template_id text references agent_templates(id),
  name text not null,
  runtime_type text not null default 'sidecar',
  status text not null check (status in ('offline', 'idle', 'running', 'error')),
  host_id text,
  container_id text,
  container_name text,
  volume_name text,
  sidecar_internal_url text,
  sidecar_url text,
  gateway_agent_id text,
  workspace text not null default '',
  session_key text not null,
  profile jsonb,
  emoji text,
  model text,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create index if not exists idx_agents_user_id on agents(user_id);
create index if not exists idx_agents_container_name on agents(container_name);
create index if not exists idx_agents_status on agents(status);

create table if not exists agent_runtime_instances (
  id text primary key,
  agent_id text not null references agents(id) on delete cascade,
  host_id text not null references host_nodes(id),
  runtime_type text not null default 'docker',
  image text not null,
  container_id text,
  container_name text not null,
  status text not null default 'unknown' check (status in ('unknown', 'creating', 'starting', 'running', 'stopped', 'error', 'removed')),
  health text,
  volume_name text,
  network_name text,
  sidecar_internal_url text,
  sidecar_url text,
  resource_limits jsonb not null default '{}'::jsonb,
  latest_stats jsonb not null default '{}'::jsonb,
  error_message text,
  started_at timestamptz,
  stopped_at timestamptz,
  last_heartbeat_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_agent_runtime_instances_agent_id on agent_runtime_instances(agent_id);
create index if not exists idx_agent_runtime_instances_host_id on agent_runtime_instances(host_id);
create index if not exists idx_agent_runtime_instances_container_name on agent_runtime_instances(container_name);
create index if not exists idx_agent_runtime_instances_status on agent_runtime_instances(status);

create table if not exists tasks (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  agent_id text references agents(id) on delete set null,
  session_key text,
  title text not null,
  user_input text not null,
  intent text not null,
  status text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create index if not exists idx_tasks_user_id_created_at on tasks(user_id, created_at desc);
create index if not exists idx_tasks_agent_id on tasks(agent_id);

create table if not exists messages (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  task_id text not null references tasks(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  status text,
  context_file_ids jsonb,
  parent_message_id text,
  plan_steps jsonb,
  tool_calls jsonb,
  created_at timestamptz not null
);

create index if not exists idx_messages_task_id_created_at on messages(task_id, created_at);

create table if not exists agent_events (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  task_id text not null references tasks(id) on delete cascade,
  type text not null,
  title text not null,
  message text,
  status text,
  payload jsonb,
  created_at timestamptz not null
);

create index if not exists idx_agent_events_task_id_created_at on agent_events(task_id, created_at);

create table if not exists approvals (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  task_id text not null references tasks(id) on delete cascade,
  title text not null,
  description text not null,
  action text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create index if not exists idx_approvals_task_id on approvals(task_id);

create table if not exists artifacts (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  task_id text not null references tasks(id) on delete cascade,
  type text not null,
  title text not null,
  format text not null,
  content jsonb not null default '{}'::jsonb,
  file_asset jsonb,
  created_at timestamptz not null
);

create index if not exists idx_artifacts_task_id_created_at on artifacts(task_id, created_at);

create table if not exists file_assets (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  task_id text references tasks(id) on delete set null,
  message_id text,
  agent_id text references agents(id) on delete set null,
  artifact_id text,
  version_group_id text not null,
  version integer not null,
  parent_file_id text,
  folder_id text,
  name text not null,
  title text not null,
  category text not null,
  source text not null,
  mime_type text not null,
  extension text not null,
  size_bytes bigint not null,
  content_hash text,
  duplicate_of_file_id text,
  path text not null,
  workspace_path text not null,
  summary text,
  preview_text text,
  tags jsonb,
  is_favorite boolean,
  deleted_at timestamptz,
  deleted_by text,
  permissions jsonb,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create index if not exists idx_file_assets_user_id_updated_at on file_assets(user_id, updated_at desc);
create index if not exists idx_file_assets_task_id on file_assets(task_id);
