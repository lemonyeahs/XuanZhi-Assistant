import type { FastifyInstance } from 'fastify';
import type { Agent, AgentRuntimeType, AgentStatus, ModelProviderPreset, Task } from '@xuanzhi/shared/protocol';

import type { AppDependencies } from '../app/dependencies.js';
import { getOpenClawClient } from '../agents/openclawClient.js';
import { readOpenClawAgentFile } from '../agents/openclawNative.js';
import { buildProfileFiles, syncAgentProfileFiles } from '../agents/profileFiles.js';
import { createXuanzhiWorkspacePath } from '../agents/workspace.js';
import { requireUserAuth } from '../http/taskGuards.js';
import { SidecarClient } from '../runtime/sidecarClient.js';
import { isAgentStatus } from '../schemas/protocolValidators.js';

const PROFILE_FILE_NAMES = ['USER.md', 'AGENTS.md', 'IDENTITY.md', 'SOUL.md', 'MEMORY.md', 'BOOTSTRAP.md'] as const;

function defaultAgentName(username: string) {
  return username === 'main' ? 'OpenClaw main' : `${username} 的 OpenClaw Agent`;
}

function defaultAgentOptions(username: string) {
  const workspace = createXuanzhiWorkspacePath(username);
  const runtimeDefaults = {
    workspace,
    runtimeType: 'sidecar' as const,
    templateId: 'openclaw-standard',
  };
  return username === 'main'
    ? { ...runtimeDefaults, gatewayAgentId: 'main' }
    : runtimeDefaults;
}

function agentDisplayName(agent: Agent) {
  return agent.profile?.agentName?.trim() || agent.name.trim() || agent.id;
}

function workspaceNameSegment(value: string) {
  return value
    .trim()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function taskIdFromSessionKey(sessionKey: string) {
  return `session_${sessionKey.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 96)}`;
}

function uniqueSessionLabel(title: string, taskId: string) {
  return `${title} (${taskId.slice(-8)})`;
}

function canonicalSessionKey(gatewayAgentId: string, key: string) {
  return key === 'main' ? `agent:${gatewayAgentId}:main` : `agent:${gatewayAgentId}:${key}`;
}

function isDuplicateSessionLabelError(error: unknown) {
  return error instanceof Error && /label already in use/i.test(error.message);
}

async function findGatewaySession(sessionKey: string) {
  const payload = await getOpenClawClient().request<{
    sessions?: Array<{ key?: string; sessionKey?: string }>;
    items?: Array<{ key?: string; sessionKey?: string }>;
  }>('sessions.list', { limit: 100 }).catch(() => null);
  const sessions = payload?.sessions ?? payload?.items ?? [];
  return sessions.find((session) => session.key === sessionKey || session.sessionKey === sessionKey);
}

async function ensureGatewaySession(input: { key: string; agentId: string; label: string; parentSessionKey?: string }) {
  const expectedKey = canonicalSessionKey(input.agentId, input.key);
  const existing = await findGatewaySession(expectedKey);
  if (existing) {
    return { key: expectedKey };
  }

  try {
    const created = await getOpenClawClient().request<{ key?: string; sessionKey?: string }>('sessions.create', input);
    return { key: created.key ?? created.sessionKey ?? expectedKey };
  } catch (error) {
    if (!isDuplicateSessionLabelError(error)) {
      throw error;
    }
    const afterConflict = await findGatewaySession(expectedKey);
    if (afterConflict) {
      return { key: expectedKey };
    }
    throw error;
  }
}

function taskFromMainSession(agent: Agent, sessionKey: string, label: string): Task {
  const now = new Date().toISOString();
  return {
    id: taskIdFromSessionKey(sessionKey),
    userId: agent.userId,
    agentId: agent.id,
    sessionKey,
    title: label,
    userInput: label,
    intent: 'general',
    status: 'completed',
    createdAt: now,
    updatedAt: now,
  };
}

function taskFromSidecarMain(agent: Agent): Task {
  return taskFromMainSession(agent, `agent:${agent.gatewayAgentId || agent.id}:main`, `${agentDisplayName(agent)} 的主对话`);
}

function taskBelongsToAgent(task: Task | undefined, agent: Agent) {
  return Boolean(task && task.userId === agent.userId && task.agentId === agent.id);
}

function isSidecarAgent(agent: Agent, dependencies: AppDependencies) {
  return Boolean(
    agent.sidecarUrl?.trim()
    || dependencies.config.runtime.sidecarUrl?.trim()
    || (
      dependencies.config.features.runtimeContainers
      && !agent.gatewayAgentId
      && agent.templateId
    ),
  );
}

async function ensureMainSession(agent: Agent) {
  if (!agent.gatewayAgentId) {
    throw new Error('OpenClaw Agent is not connected');
  }
  return ensureGatewaySession({
    key: 'main',
    agentId: agent.gatewayAgentId,
    label: `${agentDisplayName(agent)} 的主对话`,
  });
}

async function ensureGatewayAgent(agent: Agent, dependencies: AppDependencies) {
  const client = getOpenClawClient();
  if (!client.isConnected()) {
    await client.connect();
  }

  if (agent.gatewayAgentId) {
    return agent;
  }

  const listResult = await client.request<{
    agents?: Array<{ id: string; name?: string; workspace?: string }>;
  }>('agents.list');
  const existing = listResult?.agents?.find((item) => item.workspace === agent.workspace);
  if (existing?.id) {
    return dependencies.store.updateAgentGatewayInfo(
      agent.id,
      existing.id,
      existing.workspace ?? agent.workspace,
    ) ?? agent;
  }

  const created = await client.request<{
    agentId: string;
    workspace?: string;
  }>('agents.create', {
    name: agentDisplayName(agent),
    workspace: agent.workspace,
    emoji: agent.emoji,
    model: agent.model,
  });

  return dependencies.store.updateAgentGatewayInfo(
    agent.id,
    created.agentId,
    created.workspace ?? agent.workspace,
  ) ?? agent;
}

async function syncAgentProfileToGateway(agent: Agent, dependencies: AppDependencies) {
  if (!agent.profile) {
    return;
  }

  try {
    const gatewayAgent = await ensureGatewayAgent(agent, dependencies);
    if (!gatewayAgent.gatewayAgentId) {
      return;
    }
    await syncAgentProfileFiles(getOpenClawClient(), gatewayAgent);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[agents] Gateway profile sync failed:', message);
  }
}

async function syncAgentProfileToSidecar(agent: Agent, dependencies: AppDependencies) {
  if (!agent.profile) {
    return undefined;
  }
  const sidecarUrl = agent.sidecarUrl?.trim()
    || agent.sidecarInternalUrl?.trim()
    || dependencies.config.runtime.sidecarUrl?.trim();
  if (!sidecarUrl) {
    return undefined;
  }

  const client = new SidecarClient(sidecarUrl, dependencies.config.runtime.sidecarRequestTimeoutMs);
  const files = buildProfileFiles(agent);
  return client.initialize({
    agentId: agent.id,
    templateId: agent.templateId,
    profile: agent.profile,
    model: {
      provider: dependencies.config.modelProvider.type,
      baseUrl: dependencies.config.modelProvider.baseUrl,
      name: dependencies.config.modelProvider.model,
    },
    files,
  }).catch(async (error) => {
    if (!/not found|404/i.test(error instanceof Error ? error.message : String(error))) {
      throw error;
    }
    return client.configure({
      agentId: agent.id,
      templateId: agent.templateId,
      profile: agent.profile,
      model: {
        provider: dependencies.config.modelProvider.type,
        baseUrl: dependencies.config.modelProvider.baseUrl,
        name: dependencies.config.modelProvider.model,
      },
      files,
    });
  });
}

async function syncAgentProfileToRuntime(agent: Agent, dependencies: AppDependencies) {
  if (agent.sidecarUrl?.trim() || agent.sidecarInternalUrl?.trim() || dependencies.config.runtime.sidecarUrl?.trim()) {
    return syncAgentProfileToSidecar(agent, dependencies);
  }
  await syncAgentProfileToGateway(agent, dependencies);
  return undefined;
}

function assertAgentAccess(agent: Agent | undefined, userId: string, isAdmin: boolean) {
  if (!agent) {
    return false;
  }
  return isAdmin || agent.userId === userId;
}

function normalizeRuntimeType(value: unknown): AgentRuntimeType | undefined {
  return value === 'sidecar' || value === 'legacy-openclaw' ? value : undefined;
}

function normalizeOptionalString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeRequiredString(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required`);
  }
  return value.trim();
}

function publicModelConfig(agent: Agent, dependencies: AppDependencies) {
  return agent.modelConfig ?? {
    provider: dependencies.config.modelProvider.type,
    baseUrl: dependencies.config.modelProvider.baseUrl,
    model: agent.model || dependencies.config.modelProvider.model,
    apiKeyConfigured: false,
    updatedAt: agent.updatedAt,
  };
}

function defaultModelConfig(dependencies: AppDependencies) {
  return {
    provider: dependencies.config.modelProvider.type,
    baseUrl: dependencies.config.modelProvider.baseUrl,
    model: dependencies.config.modelProvider.model,
    apiKeyConfigured: false,
    updatedAt: new Date().toISOString(),
  };
}

function modelProviderPresets(local: ModelProviderPreset): ModelProviderPreset[] {
  return [
    local,
    {
      key: 'openai',
      name: 'OpenAI',
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      model: '',
      description: '填写 API Key 后获取账号可用模型列表，再选择具体模型。',
      requiresApiKey: true,
      category: 'cloud',
    },
    {
      key: 'deepseek',
      name: 'DeepSeek',
      provider: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      model: '',
      description: '填写 API Key 后从 DeepSeek 接口读取真实可用模型。',
      requiresApiKey: true,
      category: 'cloud',
    },
    {
      key: 'siliconflow',
      name: 'SiliconFlow',
      provider: 'openai-compatible',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: '',
      description: '填写 API Key 后获取 SiliconFlow 账号下的模型列表。',
      requiresApiKey: true,
      category: 'cloud',
    },
    {
      key: 'custom',
      name: 'Custom',
      provider: 'openai-compatible',
      baseUrl: '',
      model: '',
      description: '填入任意 OpenAI-compatible 服务的 Base URL、模型名和 API Key。',
      requiresApiKey: false,
      category: 'custom',
    },
  ];
}

async function probeOpenAiCompatibleModels(baseUrl: string, apiKey?: string, timeoutMs = 3_500) {
  const url = `${baseUrl.replace(/\/+$/, '')}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {};
    if (apiKey?.trim()) {
      headers.authorization = `Bearer ${apiKey.trim()}`;
    }
    const response = await fetch(url, {
      signal: controller.signal,
      headers,
    });
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403
        ? 'API Key 无效或无权访问模型列表'
        : `模型列表请求失败：HTTP ${response.status}`;
      return { available: false, reason };
    }
    const payload = await response.json().catch(() => ({})) as { data?: Array<{ id?: string }> };
    const modelIds = Array.isArray(payload.data)
      ? payload.data.map((item) => item.id).filter((id): id is string => Boolean(id))
      : [];
    return { available: true, modelIds };
  } catch (error) {
    return {
      available: false,
      reason: error instanceof Error && error.name === 'AbortError'
        ? '模型列表请求超时'
        : error instanceof Error
          ? error.message
          : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function discoverLocalModelPreset(dependencies: AppDependencies): Promise<ModelProviderPreset> {
  const configured = dependencies.config.modelProvider;
  const baseUrl = configured.baseUrl.replace(/\/+$/, '');
  const probe = await probeOpenAiCompatibleModels(baseUrl);
  const modelIds = probe.modelIds ?? [];
  const model = modelIds[0] || configured.model;
  return {
    key: 'local-vllm',
    name: '本地 vLLM',
    provider: configured.type,
    baseUrl,
    model,
    description: probe.available
      ? '已检测到本地 OpenAI-compatible 模型服务，可直接选择。'
      : '未检测到本地 vLLM 服务；如果一体机已启动模型容器，请检查 Base URL 和网络。',
    requiresApiKey: false,
    category: 'local',
    available: probe.available,
    reason: probe.available ? undefined : probe.reason,
    modelIds,
  };
}

async function ensureAgentSidecarClient(agent: Agent, dependencies: AppDependencies) {
  let workingAgent = agent;
  if (dependencies.config.features.runtimeContainers && !workingAgent.containerName) {
    workingAgent = await dependencies.services.hostRuntime.prepareAgentContainer(workingAgent.id);
  }
  if (dependencies.config.features.runtimeContainers && workingAgent.containerName) {
    const status = await dependencies.services.hostRuntime.inspectAgentContainer(workingAgent.id);
    if (!status.running) {
      workingAgent = await dependencies.services.hostRuntime.startAgentContainer(workingAgent.id);
    }
  }
  const sidecarUrl = workingAgent.sidecarUrl?.trim()
    || workingAgent.sidecarInternalUrl?.trim()
    || dependencies.config.runtime.sidecarUrl?.trim();
  if (!sidecarUrl) {
    throw new Error('Agent sidecar is not configured');
  }
  return new SidecarClient(sidecarUrl, dependencies.config.runtime.sidecarRequestTimeoutMs);
}

async function readProfileFiles(agent: Agent) {
  if (!agent.gatewayAgentId) {
    return PROFILE_FILE_NAMES.map((name) => ({ name, content: '', available: false }));
  }

  return Promise.all(
    PROFILE_FILE_NAMES.map(async (name) => {
      try {
        const result = await readOpenClawAgentFile(agent.gatewayAgentId!, name);
        const content = result?.file?.content ?? '';
        return { name, content, available: Boolean(content) };
      } catch (error) {
        return {
          name,
          content: '',
          available: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
}

async function readRuntimeProfileFiles(agent: Agent, dependencies: AppDependencies) {
  const sidecarUrl = agent.sidecarUrl?.trim()
    || agent.sidecarInternalUrl?.trim()
    || dependencies.config.runtime.sidecarUrl?.trim();
  if (sidecarUrl) {
    const client = new SidecarClient(sidecarUrl, dependencies.config.runtime.sidecarRequestTimeoutMs);
    return client
      .readProfileFiles([...PROFILE_FILE_NAMES])
      .then((result) => result.files.map((file) => ({
        name: file.name,
        content: file.content ?? '',
        available: Boolean(file.available ?? file.content),
        error: file.error,
      })))
      .catch((error) => PROFILE_FILE_NAMES.map((name) => ({
        name,
        content: '',
        available: false,
        error: error instanceof Error ? error.message : String(error),
      })));
  }

  return readProfileFiles(agent);
}

export function registerAgentRoutes(app: FastifyInstance, dependencies: AppDependencies) {
  app.post('/api/agents', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    if (auth.user.role !== 'admin') {
      return reply.status(403).send({ message: '普通用户注册后会自动分配一个 Agent，不能手动新建多个 Agent' });
    }

    const body = request.body as {
      name?: string;
      profile?: Agent['profile'];
      emoji?: string;
      model?: string;
    };
    const agentName = body.name?.trim() || body.profile?.agentName?.trim() || '新的玄知助理';
    const profile = body.profile
      ? { ...body.profile, agentName: body.profile.agentName || agentName }
      : null;
    const agent = dependencies.services.agents.createAgent(
      auth.user.id,
      agentName,
      {
        profile,
        emoji: body.emoji,
        model: body.model,
        workspace: createXuanzhiWorkspacePath(
          `${auth.user.username}-${workspaceNameSegment(agentName) || 'agent'}-${Date.now().toString(36)}`,
        ),
      },
    );
    return reply.status(201).send(agent);
  });

  app.get('/api/agents', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const agents = dependencies.services.agents.listAgentsForUser(auth.user.id);
    if (agents.length > 0) {
      return agents;
    }
    const agent = dependencies.services.agents.ensureAgent(
      auth.user.id,
      defaultAgentName(auth.user.username),
      defaultAgentOptions(auth.user.username),
    );
    return [agent];
  });

  app.get('/api/agent-templates', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    return dependencies.services.hostRuntime.listTemplates();
  });

  app.get('/api/models/options', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const local = await discoverLocalModelPreset(dependencies);
    return {
      defaultConfig: defaultModelConfig(dependencies),
      local,
      presets: modelProviderPresets(local),
      updatedAt: new Date().toISOString(),
    };
  });

  app.post('/api/models/probe', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const body = request.body as {
      provider?: unknown;
      baseUrl?: unknown;
      apiKey?: unknown;
    };

    let provider: string;
    let baseUrl: string;
    try {
      provider = normalizeRequiredString(body.provider, 'provider');
      baseUrl = normalizeRequiredString(body.baseUrl, 'baseUrl').replace(/\/+$/, '');
    } catch (error) {
      return reply.status(400).send({ message: error instanceof Error ? error.message : String(error) });
    }
    if (provider !== 'openai-compatible') {
      return reply.status(400).send({ message: 'Only OpenAI-compatible providers are supported for model discovery' });
    }

    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined;
    const probe = await probeOpenAiCompatibleModels(baseUrl, apiKey, 5_000);
    if (!probe.available) {
      return reply.status(400).send({
        available: false,
        provider,
        baseUrl,
        modelIds: [],
        checkedAt: new Date().toISOString(),
        reason: probe.reason || '模型列表不可用',
      });
    }
    return {
      available: true,
      provider,
      baseUrl,
      modelIds: probe.modelIds ?? [],
      checkedAt: new Date().toISOString(),
    };
  });

  app.get('/api/agents/:agentId', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }
    return agent;
  });

  app.patch('/api/agents/:agentId/status', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const body = request.body as { status?: AgentStatus };

    if (!isAgentStatus(body.status)) {
      return reply.status(400).send({ message: 'Agent 状态无效' });
    }

    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }

    return dependencies.services.agents.updateAgentStatus(agentId, body.status);
  });

  app.get('/api/agents/:agentId/runtime', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }
    if (!agent) return reply.status(404).send({ message: 'Agent 不存在' });

    const sidecarUrl = agent.sidecarUrl?.trim() || dependencies.config.runtime.sidecarUrl?.trim();
    const mode = sidecarUrl
      ? 'sidecar'
      : 'legacy-openclaw';
    const sidecar = sidecarUrl
      ? await new SidecarClient(sidecarUrl, dependencies.config.runtime.sidecarRequestTimeoutMs)
          .status(1_500)
          .then((status) => ({ ok: true, status }))
          .catch((error) => ({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }))
      : undefined;

    return {
      mode,
      runtimeType: agent.runtimeType ?? dependencies.config.runtime.defaultType,
      templateId: agent.templateId,
      hostId: agent.hostId,
      containerId: agent.containerId,
      containerName: agent.containerName,
      volumeName: agent.volumeName,
      sidecarInternalUrl: agent.sidecarInternalUrl,
      sidecarUrl,
      gatewayAgentId: agent.gatewayAgentId,
      sidecar,
    };
  });

  app.patch('/api/agents/:agentId/runtime', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    if (auth.user.role !== 'admin') {
      return reply.status(403).send({ message: '只有管理员可以修改 Agent 运行时' });
    }

    const { agentId } = request.params as { agentId: string };
    const body = request.body as {
      runtimeType?: unknown;
      templateId?: unknown;
      containerId?: unknown;
      sidecarUrl?: unknown;
    };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!agent) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }

    const runtimeType = normalizeRuntimeType(body.runtimeType);
    if (body.runtimeType !== undefined && !runtimeType) {
      return reply.status(400).send({ message: 'runtimeType 必须是 legacy-openclaw 或 sidecar' });
    }

    const updated = dependencies.services.agents.updateAgentRuntimeInfo(agentId, {
      runtimeType,
      templateId: normalizeOptionalString(body.templateId),
      containerId: normalizeOptionalString(body.containerId) ?? null,
      sidecarUrl: normalizeOptionalString(body.sidecarUrl) ?? null,
    });
    return updated;
  });

  app.post('/api/agents/:agentId/container/prepare', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    if (auth.user.role !== 'admin') {
      return reply.status(403).send({ message: '只有管理员可以部署 Agent 容器' });
    }

    const { agentId } = request.params as { agentId: string };
    const body = request.body as { templateId?: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!agent) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }

    try {
      return await dependencies.services.hostRuntime.prepareAgentContainer(agentId, body.templateId);
    } catch (error) {
      return reply.status(502).send({
        message: 'Agent 容器准备失败',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/agents/:agentId/container/start', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    if (auth.user.role !== 'admin') {
      return reply.status(403).send({ message: '只有管理员可以启动 Agent 容器' });
    }

    const { agentId } = request.params as { agentId: string };
    try {
      return await dependencies.services.hostRuntime.startAgentContainer(agentId);
    } catch (error) {
      return reply.status(502).send({
        message: 'Agent 容器启动失败',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/agents/:agentId/container/stop', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    if (auth.user.role !== 'admin') {
      return reply.status(403).send({ message: '只有管理员可以停止 Agent 容器' });
    }

    const { agentId } = request.params as { agentId: string };
    try {
      return await dependencies.services.hostRuntime.stopAgentContainer(agentId);
    } catch (error) {
      return reply.status(502).send({
        message: 'Agent 容器停止失败',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get('/api/agents/:agentId/container', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }

    try {
      return await dependencies.services.hostRuntime.inspectAgentContainer(agentId);
    } catch (error) {
      return reply.status(502).send({
        message: 'Agent 容器状态检查失败',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.patch('/api/agents/:agentId/profile', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const body = request.body as { profile?: Record<string, unknown> };

    if (!body.profile || typeof body.profile !== 'object') {
      return reply.status(400).send({ message: 'Profile 数据无效' });
    }

    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }

    const updated = dependencies.services.agents.updateAgentProfile(
      agentId,
      body.profile as Agent['profile'],
    );
    if (!updated) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }

    void syncAgentProfileToRuntime(updated, dependencies).catch((error) => {
      console.error('[agents] Runtime profile sync failed:', error instanceof Error ? error.message : String(error));
    });
    return updated;
  });

  app.get('/api/agents/:agentId/model', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent not found' });
    }
    return publicModelConfig(agent!, dependencies);
  });

  app.patch('/api/agents/:agentId/model', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const body = request.body as {
      provider?: unknown;
      baseUrl?: unknown;
      model?: unknown;
      apiKey?: unknown;
    };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent not found' });
    }

    let provider: string;
    let baseUrl: string;
    let model: string;
    try {
      provider = normalizeRequiredString(body.provider, 'provider');
      baseUrl = normalizeRequiredString(body.baseUrl, 'baseUrl').replace(/\/+$/, '');
      model = normalizeRequiredString(body.model, 'model');
    } catch (error) {
      return reply.status(400).send({ message: error instanceof Error ? error.message : String(error) });
    }
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined;

    try {
      const client = await ensureAgentSidecarClient(agent!, dependencies);
      const runtimeConfig = await client.configureModel({ provider, baseUrl, model, apiKey });
      const updated = dependencies.services.agents.updateAgentModelConfig(agentId, {
        provider,
        baseUrl,
        model,
        apiKeyConfigured: runtimeConfig.apiKeyConfigured,
        updatedAt: new Date().toISOString(),
      });
      return updated?.modelConfig ?? publicModelConfig(agent!, dependencies);
    } catch (error) {
      return reply.status(502).send({
        message: '模型配置保存失败',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/agents/:agentId/initialize', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const body = request.body as {
      templateId?: string;
      profile?: Agent['profile'];
    };

    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent not found' });
    }
    if (!agent) {
      return reply.status(404).send({ message: 'Agent not found' });
    }

    let workingAgent = agent;
    if (body.profile) {
      const updated = dependencies.services.agents.updateAgentProfile(agentId, body.profile);
      if (updated) {
        workingAgent = updated;
      }
    }

    const templateId = body.templateId || workingAgent.templateId || 'openclaw-standard';
    if (!dependencies.config.features.runtimeContainers) {
      const updated = dependencies.services.agents.updateAgentRuntimeInfo(agentId, {
        runtimeType: 'sidecar',
        templateId,
      }) ?? workingAgent;
      const runtimeInitialization = await syncAgentProfileToRuntime(updated, dependencies);
      return {
        agent: updated,
        provisioning: {
          ok: true,
          status: 'shared-sidecar',
        },
        runtimeInitialization,
      };
    }

    try {
      const prepared = await dependencies.services.hostRuntime.prepareAgentContainer(agentId, templateId);
      const started = dependencies.config.runtime.startProvisionedContainers
        ? await dependencies.services.hostRuntime.startAgentContainer(prepared.id)
        : prepared;
      const runtimeInitialization = await syncAgentProfileToRuntime(started, dependencies);
      return {
        agent: started,
        provisioning: {
          ok: true,
          status: dependencies.config.runtime.startProvisionedContainers ? 'ready' : 'prepared',
        },
        runtimeInitialization,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failed = dependencies.services.agents.updateAgentStatus(agentId, 'error') ?? workingAgent;
      return reply.status(502).send({
        message: `Agent initialization failed: ${message}`,
        agent: failed,
        provisioning: {
          ok: false,
          status: 'failed',
          error: message,
        },
      });
    }
  });

  app.post('/api/agents/:agentId/sync-profile', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent not found' });
    }
    if (!agent?.profile) {
      return reply.status(400).send({ message: 'Agent profile is not initialized' });
    }

    await syncAgentProfileToRuntime(agent, dependencies);
    const updated = dependencies.services.agents.getAgent(agentId) ?? agent;
    return updated;
  });

  app.get('/api/agents/:agentId/openclaw-profile', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent not found' });
    }
    if (!agent) {
      return reply.status(404).send({ message: 'Agent not found' });
    }

    const isSidecarRuntime = isSidecarAgent(agent, dependencies);
    const runtimeAgent = isSidecarRuntime
      ? agent
      : await ensureGatewayAgent(agent, dependencies).catch(() => agent);
    const files = await readRuntimeProfileFiles(runtimeAgent, dependencies);
    const identity = !isSidecarRuntime && runtimeAgent.gatewayAgentId
      ? await getOpenClawClient()
          .request('agent.identity.get', { agentId: runtimeAgent.gatewayAgentId })
          .catch(() => null)
      : null;

    return {
      agent: runtimeAgent,
      identity,
      files,
      bootstrapFiles: PROFILE_FILE_NAMES,
    };
  });

  app.post('/api/agents/:agentId/main-task', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent not found' });
    }
    if (!agent) {
      return reply.status(404).send({ message: 'Agent not found' });
    }

    if (isSidecarAgent(agent, dependencies)) {
      const task = taskFromSidecarMain(agent);
      return dependencies.store.upsertTask(task);
    }

    const gatewayAgent = await ensureGatewayAgent(agent, dependencies);
    if (!gatewayAgent.gatewayAgentId) {
      return reply.status(502).send({ message: 'OpenClaw Agent is not connected' });
    }

    const label = `${agentDisplayName(gatewayAgent)} 的主对话`;
    const expectedSessionKey = `agent:${gatewayAgent.gatewayAgentId}:main`;
    const expectedTaskId = taskIdFromSessionKey(expectedSessionKey);
    const existingTask = dependencies.store.tasks.get(expectedTaskId);
    if (taskBelongsToAgent(existingTask, gatewayAgent)) {
      return existingTask;
    }

    const session = await ensureMainSession(gatewayAgent);
    const task = taskFromMainSession(gatewayAgent, session.key, label);
    return dependencies.store.upsertTask(task);
  });

  app.post('/api/agents/:agentId/conversations', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const body = request.body as { title?: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent not found' });
    }
    if (!agent) {
      return reply.status(404).send({ message: 'Agent not found' });
    }

    if (isSidecarAgent(agent, dependencies)) {
      const title = body.title?.trim() || '新对话';
      const task = dependencies.services.tasks.createTask({
        userId: agent.userId,
        agentId: agent.id,
        title,
        userInput: title,
        intent: 'general',
      });
      dependencies.store.updateTaskSessionKey(task.id, `agent:${agent.gatewayAgentId || agent.id}:task:${task.id}`);
      return dependencies.services.tasks.updateStatus(task.id, 'completed', agent.userId) ?? task;
    }

    const gatewayAgent = await ensureGatewayAgent(agent, dependencies);
    if (!gatewayAgent.gatewayAgentId) {
      return reply.status(502).send({ message: 'OpenClaw Agent is not connected' });
    }

    const title = body.title?.trim() || '新对话';
    const mainSession = await ensureMainSession(gatewayAgent);
    const task = dependencies.services.tasks.createTask({
      userId: gatewayAgent.userId,
      agentId: gatewayAgent.id,
      title,
      userInput: title,
      intent: 'general',
    });
    const session = await ensureGatewaySession({
      key: `task:${task.id}`,
      agentId: gatewayAgent.gatewayAgentId,
      label: uniqueSessionLabel(title, task.id),
      parentSessionKey: mainSession.key,
    });
    dependencies.store.updateTaskSessionKey(task.id, session.key);
    return dependencies.services.tasks.updateStatus(task.id, 'completed', gatewayAgent.userId) ?? task;
  });
}
