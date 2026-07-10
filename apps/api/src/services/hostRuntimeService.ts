import type { Agent } from '@xuanzhi/shared/protocol';

import type { AppConfig } from '../config/env.js';
import type { MemoryStore } from '../repositories/memoryStore.js';
import { getAgentTemplate, builtinAgentTemplates } from '../runtime/agentTemplates.js';
import type { HostRuntime } from '../runtime/hostRuntime.js';
import { SidecarClient } from '../runtime/sidecarClient.js';

export function createHostRuntimeService(input: {
  store: MemoryStore;
  config: AppConfig;
  hostRuntime: HostRuntime;
}) {
  const { store, config, hostRuntime } = input;
  const networkName = 'xuanzhi-agent-net';

  function requireAgent(agentId: string) {
    const agent = store.getAgent(agentId);
    if (!agent) {
      throw new Error('Agent not found');
    }
    return agent;
  }

  function resolveTemplate(agent: Agent, templateId?: string) {
    const id = templateId || agent.templateId || 'openclaw-standard';
    const template = getAgentTemplate(id);
    if (!template) {
      throw new Error(`Agent template not found: ${id}`);
    }
    return template;
  }

  async function waitForSidecarReady(sidecarUrl: string) {
    const client = new SidecarClient(sidecarUrl, config.runtime.sidecarRequestTimeoutMs);
    const deadline = Date.now() + 45_000;
    let lastError: unknown;

    while (Date.now() < deadline) {
      try {
        const health = await client.health(2_000);
        if (health.ok) {
          return health;
        }
        lastError = new Error('Sidecar health returned ok=false');
      } catch (error) {
        lastError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Timed out waiting for Agent sidecar health check');
  }

  async function sidecarHasRequiredCapabilities(sidecarUrl: string) {
    const client = new SidecarClient(sidecarUrl, config.runtime.sidecarRequestTimeoutMs);
    try {
      const health = await client.health(2_000);
      const capabilities = new Set(health.capabilities ?? []);
      return capabilities.has('capability-center.catalog')
        && capabilities.has('extensions.invoke')
        && capabilities.has('workspace-files.read')
        && capabilities.has('workspace-files.list');
    } catch {
      return false;
    }
  }

  return {
    listTemplates() {
      return builtinAgentTemplates;
    },

    async prepareAgentContainer(agentId: string, templateId?: string) {
      const agent = requireAgent(agentId);
      const template = resolveTemplate(agent, templateId);
      const existingContainerName = agent.containerName;
      const existingSidecarUrl = agent.sidecarUrl?.trim() || agent.sidecarInternalUrl?.trim();
      if (existingContainerName && existingSidecarUrl) {
        const status = await hostRuntime.inspectAgentContainer(existingContainerName);
        if (status.exists) {
          const currentIsReady = status.running
            ? await sidecarHasRequiredCapabilities(existingSidecarUrl)
            : false;
          if (!currentIsReady) {
            if (status.running) {
              await hostRuntime.stopAgentContainer(existingContainerName);
            }
            await hostRuntime.removeAgentContainer(existingContainerName);
          }
        }
      }
      const ref = await hostRuntime.createAgentContainer({
        agent,
        template,
        networkName,
        modelBaseUrl: config.modelProvider.baseUrl,
        modelName: config.modelProvider.model,
      });
      return store.updateAgentRuntimeInfo(agent.id, {
        runtimeType: 'sidecar',
        templateId: template.id,
        hostId: ref.hostId,
        containerId: ref.containerId,
        containerName: ref.containerName,
        volumeName: ref.volumeName,
        sidecarInternalUrl: ref.sidecarInternalUrl,
        sidecarUrl: ref.sidecarInternalUrl,
      }) ?? agent;
    },

    async startAgentContainer(agentId: string) {
      const agent = requireAgent(agentId);
      if (!agent.containerName) {
        throw new Error('Agent container is not prepared');
      }
      await hostRuntime.startAgentContainer(agent.containerName);
      const sidecarUrl = agent.sidecarUrl?.trim() || agent.sidecarInternalUrl?.trim();
      if (sidecarUrl) {
        await waitForSidecarReady(sidecarUrl);
      }
      return store.updateAgentStatus(agent.id, 'idle') ?? agent;
    },

    async stopAgentContainer(agentId: string) {
      const agent = requireAgent(agentId);
      if (!agent.containerName) {
        throw new Error('Agent container is not prepared');
      }
      await hostRuntime.stopAgentContainer(agent.containerName);
      return store.updateAgentStatus(agent.id, 'offline') ?? agent;
    },

    async inspectAgentContainer(agentId: string) {
      const agent = requireAgent(agentId);
      if (!agent.containerName) {
        return {
          exists: false,
          running: false,
          containerName: '',
        };
      }
      return hostRuntime.inspectAgentContainer(agent.containerName);
    },

    async listAgentContainerSnapshots() {
      const agents = store.listAgents();
      return Promise.all(
        agents.map(async (agent) => {
          const status = agent.containerName
            ? await hostRuntime.inspectAgentContainer(agent.containerName).catch((error) => ({
                exists: false,
                running: false,
                containerName: agent.containerName ?? '',
                error: error instanceof Error ? error.message : String(error),
              }))
            : {
                exists: false,
                running: false,
                containerName: '',
              };
          return {
            agent,
            container: status,
          };
        }),
      );
    },

    async listUnboundAgentContainers() {
      const knownNames = new Set(
        store.listAgents()
          .map((agent) => agent.containerName)
          .filter((name): name is string => Boolean(name)),
      );
      const containers = await hostRuntime.listManagedAgentContainers();
      return containers.filter((container) => !knownNames.has(container.containerName));
    },

    async removeUnboundAgentContainer(containerName: string) {
      const knownAgent = store.listAgents().find((agent) => agent.containerName === containerName);
      if (knownAgent) {
        throw new Error('Container is already bound to an Agent');
      }
      const container = await hostRuntime.inspectAgentContainer(containerName);
      if (!container.exists) {
        throw new Error('Container not found');
      }
      if (container.running) {
        throw new Error('Stop the container before removing it');
      }
      await hostRuntime.removeAgentContainer(containerName);
      return { ok: true };
    },

    async bindUnboundAgentContainer(containerName: string, agentId: string) {
      const agent = requireAgent(agentId);
      if (agent.containerName) {
        throw new Error('Target Agent already has a container');
      }
      const knownAgent = store.listAgents().find((item) => item.containerName === containerName);
      if (knownAgent) {
        throw new Error('Container is already bound to an Agent');
      }
      const container = await hostRuntime.inspectAgentContainer(containerName);
      if (!container.exists) {
        throw new Error('Container not found');
      }
      const template = resolveTemplate(agent);
      const volumeName = container.mounts?.find((mount) => mount.destination === '/workspace')?.name
        || container.mounts?.find((mount) => mount.destination === '/workspace')?.source
        || null;
      return store.updateAgentRuntimeInfo(agent.id, {
        runtimeType: 'sidecar',
        templateId: template.id,
        hostId: hostRuntime.hostId,
        containerId: container.containerId ?? null,
        containerName: container.containerName,
        volumeName,
        sidecarInternalUrl: `http://${container.containerName}:${template.sidecarPort}`,
        sidecarUrl: `http://${container.containerName}:${template.sidecarPort}`,
      }) ?? agent;
    },
  };
}

export type HostRuntimeService = ReturnType<typeof createHostRuntimeService>;
