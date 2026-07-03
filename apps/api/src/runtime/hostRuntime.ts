import type { Agent, AgentTemplate } from '@xuanzhi/shared/protocol';

export type { AgentTemplate };

export type AgentContainerSpec = {
  agent: Agent;
  template: AgentTemplate;
  networkName: string;
  modelBaseUrl?: string;
  modelName?: string;
};

export type AgentContainerRef = {
  hostId: string;
  containerId?: string;
  containerName: string;
  volumeName: string;
  sidecarInternalUrl: string;
};

export type ContainerStatus = {
  exists: boolean;
  running: boolean;
  containerId?: string;
  containerName: string;
  health?: string;
  image?: string;
  memoryLimitBytes?: number;
  nanoCpus?: number;
  pidsLimit?: number;
  mounts?: Array<{
    name?: string;
    source?: string;
    destination: string;
    type?: string;
  }>;
};

export interface HostRuntime {
  readonly hostId: string;

  ensureNetwork(networkName: string): Promise<void>;
  createAgentContainer(input: AgentContainerSpec): Promise<AgentContainerRef>;
  startAgentContainer(containerName: string): Promise<void>;
  stopAgentContainer(containerName: string): Promise<void>;
  removeAgentContainer(containerName: string): Promise<void>;
  inspectAgentContainer(containerName: string): Promise<ContainerStatus>;
  listManagedAgentContainers(): Promise<ContainerStatus[]>;
}

export function safeAgentContainerName(agentId: string) {
  return `xuanzhi-agent-${agentId.replace(/[^a-zA-Z0-9_.-]+/g, '-').slice(0, 48)}`;
}

export function safeAgentVolumeName(agentId: string) {
  return `xuanzhi-agent-workspace-${agentId.replace(/[^a-zA-Z0-9_.-]+/g, '-').slice(0, 48)}`;
}
