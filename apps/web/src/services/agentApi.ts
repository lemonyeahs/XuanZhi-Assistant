import { authFetch } from './apiClient';
import type { Agent, AgentModelConfig, AgentTemplate, ModelOptionsResponse, ModelProbeResponse, Task, XuanzhiAgentProfile } from '../types/protocol';

export type SkillCatalogItem = {
  slug: string;
  name: string;
  version: string;
  category: string;
  summary: string;
  description: string;
  tags: string[];
  riskLevel: 'low' | 'medium' | 'high';
  allowedRoles: Array<'user' | 'admin'>;
  markdownOverview?: string;
  markdownSections?: Array<{ title: string; content: string }>;
};

export type InstalledAgentSkill = {
  slug: string;
  name: string;
  version: string;
  category?: string;
  summary?: string;
  enabled?: boolean;
  installedAt?: string;
  updatedAt?: string;
};

export type CapabilityExtensionItem = {
  slug: string;
  kind: 'plugin' | 'tool';
  name: string;
  version: string;
  summary: string;
  description: string;
  tags: string[];
  entry?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  permissions?: Array<{ scope: string; reason: string; required?: boolean }>;
  confirmation?: {
    required: boolean;
    reason?: string;
    riskLevel?: 'low' | 'medium' | 'high';
    actions?: string[];
  };
  runtime?: {
    executor?: string;
    implemented?: boolean;
    entrypoint?: string;
  };
  sourcePath?: string;
};

export type RegisteredAgentExtension = CapabilityExtensionItem & {
  enabled?: boolean;
  registeredAt?: string;
  updatedAt?: string;
};

export type CapabilityBundleItem = {
  slug: string;
  name: string;
  version: string;
  summary: string;
  description: string;
  tags: string[];
  category: string;
  useWhen: string[];
  dependencies: {
    skills: string[];
    tools: string[];
    plugins: string[];
  };
  workflow: string[];
  outputs: string[];
  installMode: 'template';
  sourcePath?: string;
};

export type InstalledAgentBundle = CapabilityBundleItem & {
  enabled?: boolean;
  installedAt?: string;
  updatedAt?: string;
};

export type BundleDependencyStatus =
  | 'already-installed'
  | 'already-registered'
  | 'missing'
  | 'not-implemented'
  | 'requires-confirmation'
  | 'failed';

export type BundleDependencyResult = {
  kind: 'skill' | 'tool' | 'plugin';
  slug: string;
  status: BundleDependencyStatus;
  name?: string;
  riskLevel?: 'low' | 'medium' | 'high';
  permissions?: Array<{ scope: string; reason: string; required?: boolean }>;
  reason?: string;
  message?: string;
};

export type OpenClawProfileFile = {
  name: string;
  content: string;
  available: boolean;
  error?: string;
};

export type OpenClawAgentProfile = {
  agent: Agent;
  identity: unknown;
  files: OpenClawProfileFile[];
  bootstrapFiles: string[];
};

export function listAgents() {
  return authFetch<Agent[]>('/api/agents');
}

export function listAgentTemplates() {
  return authFetch<AgentTemplate[]>('/api/agent-templates');
}

export function getAgent(agentId: string) {
  return authFetch<Agent>(`/api/agents/${agentId}`);
}

export function createAgent(input: {
  name: string;
  profile?: XuanzhiAgentProfile | null;
  emoji?: string;
  model?: string;
}) {
  return authFetch<Agent>('/api/agents', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateAgentStatus(agentId: string, status: string) {
  return authFetch<Agent>(`/api/agents/${agentId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function updateAgentProfile(agentId: string, profile: XuanzhiAgentProfile) {
  return authFetch<Agent>(`/api/agents/${agentId}/profile`, {
    method: 'PATCH',
    body: JSON.stringify({ profile }),
  });
}

export function getAgentModelConfig(agentId: string) {
  return authFetch<AgentModelConfig>(`/api/agents/${agentId}/model`);
}

export function getModelOptions() {
  return authFetch<ModelOptionsResponse>('/api/models/options');
}

export function probeModels(input: {
  provider: string;
  baseUrl: string;
  apiKey?: string;
}) {
  return authFetch<ModelProbeResponse>('/api/models/probe', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateAgentModelConfig(agentId: string, input: {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
}) {
  return authFetch<AgentModelConfig>(`/api/agents/${agentId}/model`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function initializeAgent(agentId: string, input: {
  templateId: string;
  profile: XuanzhiAgentProfile;
}) {
  return authFetch<{
    agent: Agent;
    provisioning: {
      ok: boolean;
      status: 'shared-sidecar' | 'prepared' | 'ready' | 'failed';
      error?: string;
    };
  }>(`/api/agents/${agentId}/initialize`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function syncAgentProfile(agentId: string) {
  return authFetch<Agent>(`/api/agents/${agentId}/sync-profile`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function getOpenClawAgentProfile(agentId: string) {
  return authFetch<OpenClawAgentProfile>(`/api/agents/${agentId}/openclaw-profile`);
}

export function openMainTask(agentId: string) {
  return authFetch<Task>(`/api/agents/${agentId}/main-task`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function createConversation(agentId: string, title = '新对话') {
  return authFetch<Task>(`/api/agents/${agentId}/conversations`, {
    method: 'POST',
    body: JSON.stringify({ title }),
  });
}
export function listSkillCatalog(query = '') {
  const suffix = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  return authFetch<{ results: SkillCatalogItem[]; bins: string[] }>(`/api/skills/catalog${suffix}`);
}

export function getSkillCatalogItem(slug: string) {
  return authFetch<SkillCatalogItem>(`/api/skills/catalog/${encodeURIComponent(slug)}`);
}

export function listAgentSkills(agentId: string) {
  return authFetch<{ ok: boolean; skills: InstalledAgentSkill[] }>(`/api/agents/${agentId}/skills`);
}

export function installAgentSkill(agentId: string, slug: string) {
  return authFetch<{ ok: boolean; installed: InstalledAgentSkill; skills: InstalledAgentSkill[] }>(
    `/api/agents/${agentId}/skills/install`,
    {
      method: 'POST',
      body: JSON.stringify({ slug }),
    },
  );
}

export function updateAgentSkill(agentId: string, slug: string, enabled: boolean) {
  return authFetch<{ ok: boolean; skill: InstalledAgentSkill }>(
    `/api/agents/${agentId}/skills/${encodeURIComponent(slug)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    },
  );
}

export function uninstallAgentSkill(agentId: string, slug: string) {
  return authFetch<{ ok: boolean; removed: InstalledAgentSkill; skills: InstalledAgentSkill[] }>(
    `/api/agents/${agentId}/skills/${encodeURIComponent(slug)}`,
    {
      method: 'DELETE',
    },
  );
}

export function listCapabilityExtensions(query = '') {
  const suffix = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  return authFetch<{ results: CapabilityExtensionItem[]; bins: string[] }>(`/api/capabilities/extensions${suffix}`);
}

export function listCapabilityBundles(query = '') {
  const suffix = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  return authFetch<{ results: CapabilityBundleItem[]; bins: string[] }>(`/api/capabilities/bundles${suffix}`);
}

export function listAgentExtensions(agentId: string) {
  return authFetch<{
    ok: boolean;
    unsupported?: boolean;
    message?: string;
    extensions: RegisteredAgentExtension[];
  }>(`/api/agents/${agentId}/extensions`);
}

export function registerAgentExtension(agentId: string, extension: Pick<CapabilityExtensionItem, 'kind' | 'slug'>) {
  return authFetch<{ ok: boolean; registered: RegisteredAgentExtension; extensions: RegisteredAgentExtension[] }>(
    `/api/agents/${agentId}/extensions/register`,
    {
      method: 'POST',
      body: JSON.stringify(extension),
    },
  );
}

export function unregisterAgentExtension(agentId: string, extension: Pick<CapabilityExtensionItem, 'kind' | 'slug'>) {
  return authFetch<{ ok: boolean; removed: RegisteredAgentExtension; extensions: RegisteredAgentExtension[] }>(
    `/api/agents/${agentId}/extensions/${encodeURIComponent(extension.kind)}/${encodeURIComponent(extension.slug)}`,
    {
      method: 'DELETE',
    },
  );
}

export function listAgentBundles(agentId: string) {
  return authFetch<{ ok: boolean; bundles: InstalledAgentBundle[] }>(`/api/agents/${agentId}/bundles`);
}

export function installAgentBundle(agentId: string, slug: string) {
  return authFetch<{
    ok: boolean;
    installed: InstalledAgentBundle;
    bundles: InstalledAgentBundle[];
    installedSkill?: InstalledAgentSkill;
    installedTemplateSkill?: InstalledAgentSkill;
    installedSkills?: InstalledAgentSkill[];
    registeredExtensions?: RegisteredAgentExtension[];
    skipped?: BundleDependencyResult[];
    missing?: BundleDependencyResult[];
    failed?: BundleDependencyResult[];
  }>(
    `/api/agents/${agentId}/bundles/install`,
    {
      method: 'POST',
      body: JSON.stringify({ slug }),
    },
  );
}

export function uninstallAgentBundle(agentId: string, slug: string) {
  return authFetch<{
    ok: boolean;
    removed: InstalledAgentBundle;
    removedSkill?: InstalledAgentSkill;
    bundles: InstalledAgentBundle[];
  }>(
    `/api/agents/${agentId}/bundles/${encodeURIComponent(slug)}`,
    {
      method: 'DELETE',
    },
  );
}
