import type { FastifyInstance } from 'fastify';
import type { Agent } from '@xuanzhi/shared/protocol';

import type { AppDependencies } from '../app/dependencies.js';
import { createXuanzhiWorkspacePath } from '../agents/workspace.js';
import { requireUserAuth } from '../http/taskGuards.js';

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

async function provisionRegisteredAgent(agent: Agent, dependencies: AppDependencies) {
  if (!dependencies.config.features.runtimeContainers || !dependencies.config.runtime.provisionOnRegister) {
    return { agent };
  }

  try {
    const prepared = await dependencies.services.hostRuntime.prepareAgentContainer(agent.id, agent.templateId);
    if (!dependencies.config.runtime.startProvisionedContainers) {
      return { agent: prepared, provisioning: { ok: true, status: 'prepared' as const } };
    }
    const started = await dependencies.services.hostRuntime.startAgentContainer(prepared.id);
    return { agent: started, provisioning: { ok: true, status: 'started' as const } };
  } catch (error) {
    const failed = dependencies.services.agents.updateAgentStatus(agent.id, 'error') ?? agent;
    return {
      agent: failed,
      provisioning: {
        ok: false,
        status: 'failed' as const,
        error: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export function registerAuthRoutes(app: FastifyInstance, dependencies: AppDependencies) {
  app.post('/api/auth/register', async (request, reply) => {
    const body = request.body as { username?: string; name?: string; password?: string };
    const result = dependencies.services.auth.register(body.username, body.name, body.password);
    if ('error' in result) {
      return reply.status(400).send({ message: result.error });
    }

    const username = result.data.user.username;
    const agent = dependencies.services.agents.createAgent(
      result.data.user.id,
      defaultAgentName(username),
      defaultAgentOptions(username),
    );
    const provisioned = await provisionRegisteredAgent(agent, dependencies);
    result.data.agent = provisioned.agent;

    return reply.status(201).send({
      ...result.data,
      agentProvisioning: provisioned.provisioning,
    });
  });

  app.post('/api/auth/login', async (request, reply) => {
    const body = request.body as { username?: string; password?: string };
    const login = dependencies.services.auth.login(body.username, body.password);
    if (!login) {
      return reply.status(401).send({ message: '用户名或密码错误' });
    }

    login.agent = dependencies.services.agents.ensureAgent(
      login.user.id,
      defaultAgentName(login.user.username),
      defaultAgentOptions(login.user.username),
    );
    return login;
  });

  app.get('/api/auth/me', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) {
      return;
    }
    const agent = dependencies.services.agents.ensureAgent(
      auth.user.id,
      defaultAgentName(auth.user.username),
      defaultAgentOptions(auth.user.username),
    );
    return {
      user: auth.user,
      agent,
    };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) {
      return;
    }
    dependencies.services.auth.logout(auth.token);
    return reply.status(204).send();
  });

  app.post('/api/auth/password', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) {
      return;
    }
    const body = request.body as { currentPassword?: string; nextPassword?: string };
    const result = dependencies.services.auth.changePassword(
      auth.user.id,
      body.currentPassword,
      body.nextPassword,
    );
    if ('error' in result) {
      return reply.status(result.status ?? 400).send({ message: result.error });
    }
    return result.data;
  });
}
