import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Agent } from '@xuanzhi/shared/protocol';

import type { AppDependencies } from '../app/dependencies.js';
import { getCapabilityBundle, listCapabilityBundles } from '../bundles/bundleCatalog.js';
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

function handleBundleError(reply: FastifyReply, action: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const status = /not configured|not prepared/i.test(message) ? 409 : 502;
  return reply.status(status).send({ message: `${action}失败: ${message}` });
}

export function registerBundleRoutes(app: FastifyInstance, dependencies: AppDependencies) {
  app.get('/api/capabilities/bundles', async (request) => {
    const query = (request.query as { q?: string }).q;
    const results = listCapabilityBundles(query);
    return {
      results,
      bins: [...new Set(results.map((item) => item.category))],
    };
  });

  app.get('/api/capabilities/bundles/:slug', async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const bundle = getCapabilityBundle(slug);
    if (!bundle) {
      return reply.status(404).send({ message: '能力包不存在' });
    }
    return bundle;
  });

  app.get('/api/agents/:agentId/bundles', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      return await client.listBundles();
    } catch (error) {
      return handleBundleError(reply, '获取 Agent 能力包', error);
    }
  });

  app.post('/api/agents/:agentId/bundles/install', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId } = request.params as { agentId: string };
    const body = request.body as { slug?: string };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }
    if (!body.slug) {
      return reply.status(400).send({ message: '请提供能力包 slug' });
    }

    const bundle = getCapabilityBundle(body.slug);
    if (!bundle) {
      return reply.status(404).send({ message: '能力包不存在' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      return reply.status(201).send(await client.installBundle(bundle));
    } catch (error) {
      return handleBundleError(reply, '安装能力包', error);
    }
  });

  app.delete('/api/agents/:agentId/bundles/:slug', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId, slug } = request.params as { agentId: string; slug: string };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent not found' });
    }
    if (!slug) {
      return reply.status(400).send({ message: 'Bundle slug is required' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      return await client.uninstallBundle(slug);
    } catch (error) {
      return handleBundleError(reply, 'Uninstall capability bundle', error);
    }
  });
}
