import type { Agent } from '@xuanzhi/shared/protocol';

import type { AppConfig } from '../config/env.js';
import type { MemoryStore } from '../repositories/memoryStore.js';
import { getAgentTemplate, builtinAgentTemplates } from '../runtime/agentTemplates.js';
import type { HostRuntime } from '../runtime/hostRuntime.js';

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

  return {
    listTemplates() {
      return builtinAgentTemplates;
    },

    async prepareAgentContainer(agentId: string, templateId?: string) {
      const agent = requireAgent(agentId);
      const template = resolveTemplate(agent, templateId);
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
        sidecarUrl: agent.sidecarUrl,
      }) ?? agent;
    },

    async startAgentContainer(agentId: string) {
      const agent = requireAgent(agentId);
      if (!agent.containerName) {
        throw new Error('Agent container is not prepared');
      }
      await hostRuntime.startAgentContainer(agent.containerName);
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
  };
}

export type HostRuntimeService = ReturnType<typeof createHostRuntimeService>;
