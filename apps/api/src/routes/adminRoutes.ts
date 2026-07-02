import type { FastifyInstance } from 'fastify';

import type { AppDependencies } from '../app/dependencies.js';
import { requireAdmin } from '../http/adminGuard.js';
import { getOpenClawClient } from '../agents/openclawClient.js';
import type { ContainerStatus } from '../runtime/hostRuntime.js';
import { SidecarClient } from '../runtime/sidecarClient.js';

type AdminContainerStatus = ContainerStatus & {
  error?: string;
};

async function buildRuntimeRows(dependencies: AppDependencies) {
  const users = dependencies.store.listUsers();
  const snapshots = await dependencies.services.hostRuntime.listAgentContainerSnapshots();

  return Promise.all(
    snapshots.map(async ({ agent, container }) => {
      const user = users.find((item) => item.id === agent.userId);
      const sidecarUrl = agent.sidecarUrl?.trim() || agent.sidecarInternalUrl?.trim();
      const sidecar = sidecarUrl
        ? await new SidecarClient(sidecarUrl, dependencies.config.runtime.sidecarRequestTimeoutMs)
            .status(1_500)
            .then((status) => ({ ok: true, status }))
            .catch((error) => ({
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            }))
        : null;

      const normalizedContainer: AdminContainerStatus = container;

      return {
        user,
        agent,
        container: normalizedContainer,
        sidecar,
        model: {
          provider: dependencies.config.modelProvider.type,
          baseUrl: dependencies.config.modelProvider.baseUrl,
          name: dependencies.config.modelProvider.model,
        },
      };
    }),
  );
}

export function registerAdminRoutes(app: FastifyInstance, dependencies: AppDependencies) {
  app.get('/api/admin/users', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    return dependencies.store.listUsers();
  });

  app.delete('/api/admin/users/:userId', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    const { userId } = request.params as { userId: string };
    if (userId === auth.user.id) {
      return reply.status(400).send({ message: '不能删除当前登录的管理员账号' });
    }
    const user = dependencies.store.getUserById(userId);
    if (!user) {
      return reply.status(404).send({ message: '用户不存在' });
    }
    const agents = dependencies.store.listAgentsByUserId(userId);
    const runningSnapshots = await Promise.all(
      agents.map(async (agent) => {
        if (!agent.containerName) return false;
        const container = await dependencies.services.hostRuntime.inspectAgentContainer(agent.id).catch(() => undefined);
        return Boolean(container?.running);
      }),
    );
    if (runningSnapshots.some(Boolean)) {
      return reply.status(409).send({ message: '该用户仍有运行中的 Agent 容器，请先停止容器' });
    }
    dependencies.store.deleteUser(userId);
    return reply.status(204).send();
  });

  app.post('/api/admin/users', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    const body = request.body as { username?: string; name?: string; password?: string; role?: 'user' | 'admin' };
    const username = body.username?.trim();
    const password = body.password?.trim();
    if (!username || !password) {
      return reply.status(400).send({ message: '用户名和密码必填' });
    }
    if (dependencies.store.findUserByUsername(username)) {
      return reply.status(409).send({ message: '用户名已存在' });
    }
    const user = dependencies.store.createUser({
      username,
      name: body.name,
      password,
      role: body.role === 'admin' ? 'admin' : 'user',
    });
    return reply.status(201).send(user);
  });

  app.post('/api/admin/users/:userId/reset-password', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    const { userId } = request.params as { userId: string };
    const body = request.body as { password?: string };
    const password = body.password?.trim();
    if (!password) {
      return reply.status(400).send({ message: '新密码不能为空' });
    }
    const user = dependencies.store.updateUserPassword(userId, password);
    if (!user) {
      return reply.status(404).send({ message: '用户不存在' });
    }
    return user;
  });

  app.get('/api/admin/agents', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    return dependencies.services.agents.listAllAgents();
  });

  app.get('/api/admin/runtime/agents', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    return buildRuntimeRows(dependencies);
  });

  app.get('/api/admin/summary', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;

    const [users, agents, runtimeAgents, unboundContainers] = await Promise.all([
      Promise.resolve(dependencies.store.listUsers()),
      Promise.resolve(dependencies.services.agents.listAllAgents()),
      buildRuntimeRows(dependencies),
      dependencies.services.hostRuntime.listUnboundAgentContainers(),
    ]);
    const stats = dependencies.store.getStats();
    const runningContainers = runtimeAgents.filter((row) => row.container.running).length;
    const existingContainers = runtimeAgents.filter((row) => row.container.exists).length;
    const healthyContainers = runtimeAgents.filter((row) => row.container.health === 'healthy' || row.sidecar?.ok).length;
    const runningUnboundContainers = unboundContainers.filter((container) => container.running).length;
    const healthyUnboundContainers = unboundContainers.filter((container) => container.health === 'healthy').length;

    return {
      users,
      agents,
      runtimeAgents,
      unboundContainers,
      stats,
      platform: {
        device: dependencies.config.device,
        runtime: {
          mode: dependencies.config.runtime.defaultType,
          containers: dependencies.config.features.runtimeContainers,
          provisionOnRegister: dependencies.config.runtime.provisionOnRegister,
          startProvisionedContainers: dependencies.config.runtime.startProvisionedContainers,
          sidecarUrl: dependencies.config.runtime.sidecarUrl ?? null,
        },
        model: dependencies.config.modelProvider,
        gateway: getOpenClawClient().getConnectionStatus(),
      },
      docker: {
        hostId: 'local',
        runtimeContainersEnabled: dependencies.config.features.runtimeContainers,
        existingContainers: existingContainers + unboundContainers.length,
        runningContainers: runningContainers + runningUnboundContainers,
        healthyContainers: healthyContainers + healthyUnboundContainers,
      },
    };
  });

  app.get('/api/admin/agents/:agentId/tasks', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.services.agents.getAgent(agentId);
    if (!agent) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }
    return dependencies.store.listTasksForUser(agent.userId);
  });

  app.get('/api/admin/gateway/agents', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    const client = getOpenClawClient();
    if (!client.isConnected()) {
      return reply.status(503).send({ message: 'Gateway 未连接', agents: [] });
    }
    try {
      const health = await client.request<{
        ok?: boolean;
        agents?: Array<unknown>;
      }>('health');
      return { ok: health.ok, agents: health.agents ?? [] };
    } catch {
      return reply.status(502).send({ message: 'Gateway 健康检查失败', agents: [] });
    }
  });

  app.get('/api/admin/stats', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    const stats = dependencies.store.getStats();
    const gatewayStatus = getOpenClawClient().getConnectionStatus();
    return { ...stats, gateway: gatewayStatus };
  });

  app.get('/api/admin/tasks', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    return dependencies.store.listAllTasks();
  });

  app.post('/api/admin/agents/:agentId/container/prepare', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    try {
      return await dependencies.services.hostRuntime.prepareAgentContainer(agentId);
    } catch (error) {
      return reply.status(502).send({ message: error instanceof Error ? error.message : '准备容器失败' });
    }
  });

  app.post('/api/admin/agents/:agentId/container/start', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    try {
      return await dependencies.services.hostRuntime.startAgentContainer(agentId);
    } catch (error) {
      return reply.status(502).send({ message: error instanceof Error ? error.message : '启动容器失败' });
    }
  });

  app.post('/api/admin/agents/:agentId/container/stop', async (request, reply) => {
    const auth = requireAdmin(request, reply, dependencies);
    if (!auth) return;
    const { agentId } = request.params as { agentId: string };
    try {
      return await dependencies.services.hostRuntime.stopAgentContainer(agentId);
    } catch (error) {
      return reply.status(502).send({ message: error instanceof Error ? error.message : '停止容器失败' });
    }
  });
}
