import { existsSync, readFileSync } from 'node:fs';

const [accountFile, agentFile] = process.argv.slice(2);

function readJson(path, fallback) {
  if (!path || !existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function sql(value) {
  if (value === undefined || value === null) return 'null';
  return `'${String(value).replace(/'/g, "''")}'`;
}

function json(value) {
  if (value === undefined || value === null) return 'null';
  return sql(JSON.stringify(value));
}

function timestamp(value) {
  return value ? sql(value) : 'now()';
}

const accounts = readJson(accountFile, { users: [] });
const agents = readJson(agentFile, { agents: [] });

console.log('begin;');

for (const user of accounts.users ?? []) {
  console.log(`
insert into users (id, username, name, email, role, password_hash, created_at, updated_at)
values (${sql(user.id)}, ${sql(user.username)}, ${sql(user.name || user.username)}, ${sql(user.email)}, ${sql(user.role || 'user')}, ${sql(user.passwordHash)}, ${timestamp(user.createdAt)}, now())
on conflict (id) do update set
  username = excluded.username,
  name = excluded.name,
  email = excluded.email,
  role = excluded.role,
  password_hash = excluded.password_hash,
  updated_at = now();
`);
}

for (const agent of agents.agents ?? []) {
  console.log(`
insert into agents (
  id, user_id, template_id, name, runtime_type, status, host_id, container_id, container_name,
  volume_name, sidecar_internal_url, sidecar_url, gateway_agent_id, workspace, session_key,
  profile, emoji, model, created_at, updated_at
) values (
  ${sql(agent.id)},
  ${sql(agent.userId)},
  ${sql(agent.templateId)},
  ${sql(agent.name)},
  ${sql(agent.runtimeType || 'sidecar')},
  ${sql(agent.status || 'offline')},
  ${sql(agent.hostId)},
  ${sql(agent.containerId)},
  ${sql(agent.containerName)},
  ${sql(agent.volumeName)},
  ${sql(agent.sidecarInternalUrl)},
  ${sql(agent.sidecarUrl)},
  ${sql(agent.gatewayAgentId)},
  ${sql(agent.workspace || '')},
  ${sql(agent.sessionKey || `xuanzhi:session:${agent.id}`)},
  ${json(agent.profile)}::jsonb,
  ${sql(agent.emoji)},
  ${sql(agent.model)},
  ${timestamp(agent.createdAt)},
  ${timestamp(agent.updatedAt || agent.createdAt)}
) on conflict (id) do update set
  user_id = excluded.user_id,
  template_id = excluded.template_id,
  name = excluded.name,
  runtime_type = excluded.runtime_type,
  status = excluded.status,
  host_id = excluded.host_id,
  container_id = excluded.container_id,
  container_name = excluded.container_name,
  volume_name = excluded.volume_name,
  sidecar_internal_url = excluded.sidecar_internal_url,
  sidecar_url = excluded.sidecar_url,
  gateway_agent_id = excluded.gateway_agent_id,
  workspace = excluded.workspace,
  session_key = excluded.session_key,
  profile = excluded.profile,
  emoji = excluded.emoji,
  model = excluded.model,
  updated_at = excluded.updated_at;
`);

  if (agent.containerName || agent.containerId || agent.volumeName || agent.sidecarUrl || agent.sidecarInternalUrl) {
    const runtimeInstanceId = `runtime_${agent.id}`;
    console.log(`
insert into agent_runtime_instances (
  id, agent_id, host_id, runtime_type, image, container_id, container_name, status,
  volume_name, network_name, sidecar_internal_url, sidecar_url, resource_limits,
  created_at, updated_at
) values (
  ${sql(runtimeInstanceId)},
  ${sql(agent.id)},
  ${sql(agent.hostId || 'local')},
  'docker',
  'xuanzhi/agent-openclaw:2026.6.10-baseline',
  ${sql(agent.containerId)},
  ${sql(agent.containerName || `xuanzhi-agent-${agent.id}`)},
  ${sql(agent.status === 'running' ? 'running' : 'unknown')},
  ${sql(agent.volumeName)},
  'xuanzhi-agent-net',
  ${sql(agent.sidecarInternalUrl)},
  ${sql(agent.sidecarUrl)},
  '{}'::jsonb,
  ${timestamp(agent.createdAt)},
  ${timestamp(agent.updatedAt || agent.createdAt)}
) on conflict (id) do update set
  host_id = excluded.host_id,
  container_id = excluded.container_id,
  container_name = excluded.container_name,
  status = excluded.status,
  volume_name = excluded.volume_name,
  network_name = excluded.network_name,
  sidecar_internal_url = excluded.sidecar_internal_url,
  sidecar_url = excluded.sidecar_url,
  updated_at = excluded.updated_at;
`);
  }
}

console.log('commit;');
