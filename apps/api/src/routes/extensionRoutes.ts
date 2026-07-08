import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Agent } from '@xuanzhi/shared/protocol';

import type { AppDependencies } from '../app/dependencies.js';
import { getCapabilityExtension, listCapabilityExtensions, type CapabilityExtensionKind } from '../extensions/extensionCatalog.js';
import { requireUserAuth } from '../http/taskGuards.js';
import { SidecarClient } from '../runtime/sidecarClient.js';

function assertAgentAccess(agent: Agent | undefined, userId: string, isAdmin: boolean) {
  return Boolean(agent && (isAdmin || agent.userId === userId));
}

function sidecarClientForAgent(agent: Agent, dependencies: AppDependencies) {
  return SidecarClient.fromAgent(
    agent,
    dependencies.config.runtime.sidecarUrl,
    dependencies.config.runtime.sidecarRequestTimeoutMs,
  );
}

async function ensureAgentSidecar(agent: Agent, dependencies: AppDependencies) {
  const runtimeContainers = dependencies.config.features.runtimeContainers;
  let current = agent;

  if (runtimeContainers && !current.containerName) {
    current = await dependencies.services.hostRuntime.prepareAgentContainer(current.id);
  }

  if (runtimeContainers && current.containerName) {
    const status = await dependencies.services.hostRuntime.inspectAgentContainer(current.id);
    if (!status.exists) {
      current = await dependencies.services.hostRuntime.prepareAgentContainer(current.id, current.templateId);
    }
  }

  if (runtimeContainers && current.containerName) {
    const status = await dependencies.services.hostRuntime.inspectAgentContainer(current.id);
    if (!status.running) {
      current = await dependencies.services.hostRuntime.startAgentContainer(current.id);
    }
  }

  const client = sidecarClientForAgent(current, dependencies);
  if (!client) {
    throw new Error('Agent sidecar is not configured');
  }
  return client;
}

function handleExtensionError(reply: FastifyReply, action: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const status = /not configured|not prepared/i.test(message) ? 409 : 502;
  return reply.status(status).send({ message: `${action}失败: ${message}` });
}

function isUnsupportedExtensionEndpoint(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /not found|status 404|\/agent\/extensions/i.test(message);
}

function isExtensionKind(value: string): value is CapabilityExtensionKind {
  return value === 'plugin' || value === 'tool';
}

export function registerExtensionRoutes(app: FastifyInstance, dependencies: AppDependencies) {
  app.get('/api/capabilities/extensions', async (request) => {
    const query = (request.query as { q?: string }).q;
    const results = listCapabilityExtensions(query);
    return {
      results,
      bins: [...new Set(results.map((item) => item.kind))],
    };
  });

  app.get('/api/agents/:agentId/extensions', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      return await client.listExtensions();
    } catch (error) {
      if (isUnsupportedExtensionEndpoint(error)) {
        return {
          ok: false,
          unsupported: true,
          extensions: [],
          message: '当前 Agent 容器的 Sidecar 版本不支持扩展接口，重建容器后可用。',
        };
      }
      return handleExtensionError(reply, '获取 Agent 扩展', error);
    }
  });

  app.post('/api/agents/:agentId/extensions/register', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId } = request.params as { agentId: string };
    const body = request.body as { kind?: string; slug?: string };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }
    if (!body.kind || !isExtensionKind(body.kind) || !body.slug) {
      return reply.status(400).send({ message: '请提供插件或工具类型与 slug' });
    }

    const extension = getCapabilityExtension(body.kind, body.slug);
    if (!extension) {
      return reply.status(404).send({ message: '扩展不存在' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      return reply.status(201).send(await client.registerExtension(extension));
    } catch (error) {
      if (isUnsupportedExtensionEndpoint(error)) {
        return reply.status(409).send({
          message: '当前 Agent 容器的 Sidecar 版本不支持扩展注册，请重建该 Agent 容器并保留 workspace volume。',
          unsupported: true,
        });
      }
      return handleExtensionError(reply, '注册扩展', error);
    }
  });

  app.delete('/api/agents/:agentId/extensions/:kind/:slug', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId, kind, slug } = request.params as { agentId: string; kind: string; slug: string };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }
    if (!isExtensionKind(kind) || !slug) {
      return reply.status(400).send({ message: '请提供有效的插件或工具类型与 slug' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      return await client.unregisterExtension(kind, slug);
    } catch (error) {
      if (isUnsupportedExtensionEndpoint(error)) {
        return reply.status(409).send({
          message: '当前 Agent 容器的 Sidecar 版本不支持移除扩展，请重建该 Agent 容器并保留 workspace volume。',
          unsupported: true,
        });
      }
      return handleExtensionError(reply, '移除扩展', error);
    }
  });
}
