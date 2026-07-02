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
