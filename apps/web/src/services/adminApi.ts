import { authFetch } from './apiClient';
import type { Agent, AgentContainerStatus, Task, User } from '../types/protocol';

export type AdminStats = {
  users: number;
  agents: number;
  tasks: {
    total: number;
    running: number;
    completed: number;
    failed: number;
  };
  gateway?: {
    connected: boolean;
    endpoint?: string;
  };
};

export type AdminRuntimeAgent = {
  user?: User;
  agent: Agent;
  container: AgentContainerStatus & { error?: string };
  sidecar: {
    ok: boolean;
    status?: {
      ok?: boolean;
      runtimeType?: string;
      modelProvider?: string;
      model?: string | null;
      capabilities?: string[];
    };
    error?: string;
  } | null;
  model: {
    provider: string;
    baseUrl?: string;
    name?: string;
    source?: 'runtime' | 'agent' | 'platform-default';
    label?: string;
    detail?: string;
  };
};

export type AdminSummary = {
  users: User[];
  agents: Agent[];
  runtimeAgents: AdminRuntimeAgent[];
  unboundContainers: Array<AgentContainerStatus & { error?: string }>;
  stats: AdminStats;
  platform: {
    device: {
      name: string;
      id: string;
      version: string;
      publicBaseUrl: string;
      deploymentMode: string;
    };
    runtime: {
      mode: string;
      containers: boolean;
      provisionOnRegister: boolean;
      startProvisionedContainers: boolean;
      sidecarUrl?: string | null;
    };
    model: {
      type: string;
      baseUrl?: string;
      model?: string;
    };
    gateway?: {
      connected: boolean;
      endpoint?: string;
    };
  };
  docker: {
    hostId: string;
    runtimeContainersEnabled: boolean;
    existingContainers: number;
    runningContainers: number;
    healthyContainers: number;
  };
};

export function listUsers() {
  return authFetch<User[]>('/api/admin/users');
}

export function listAgents() {
  return authFetch<Agent[]>('/api/admin/agents');
}

export function listTasks() {
  return authFetch<Task[]>('/api/admin/tasks');
}

export function getStats() {
  return authFetch<AdminStats>('/api/admin/stats');
}

export function listRuntimeAgents() {
  return authFetch<AdminRuntimeAgent[]>('/api/admin/runtime/agents');
}

export function getSummary() {
  return authFetch<AdminSummary>('/api/admin/summary');
}

export function prepareAgentContainer(agentId: string) {
  return authFetch<Agent>(`/api/admin/agents/${agentId}/container/prepare`, {
    method: 'POST',
  });
}

export function startAgentContainer(agentId: string) {
  return authFetch<Agent>(`/api/admin/agents/${agentId}/container/start`, {
    method: 'POST',
  });
}

export function stopAgentContainer(agentId: string) {
  return authFetch<Agent>(`/api/admin/agents/${agentId}/container/stop`, {
    method: 'POST',
  });
}

export function removeUnboundContainer(containerName: string) {
  return authFetch<void>(`/api/admin/runtime/unbound-containers/${encodeURIComponent(containerName)}`, {
    method: 'DELETE',
  });
}

export function bindUnboundContainer(containerName: string, agentId: string) {
  return authFetch<Agent>(`/api/admin/runtime/unbound-containers/${encodeURIComponent(containerName)}/bind`, {
    method: 'POST',
    body: JSON.stringify({ agentId }),
  });
}

export function deleteUser(userId: string) {
  return authFetch<void>(`/api/admin/users/${userId}`, {
    method: 'DELETE',
  });
}

export function createUser(input: { username: string; name?: string; password: string; role?: 'user' | 'admin' }) {
  return authFetch<User>('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function resetUserPassword(userId: string, password: string) {
  return authFetch<User>(`/api/admin/users/${userId}/reset-password`, {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
}
