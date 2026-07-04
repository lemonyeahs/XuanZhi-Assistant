import { loadConfig, type AppConfig } from '../config/env.js';
import { MemoryStore } from '../repositories/memoryStore.js';
import { StreamHub } from '../realtime/streamHub.js';
import { createAgentOrchestrator } from '../runtime/agentOrchestrator.js';
import type { HostRuntime } from '../runtime/hostRuntime.js';
import { LocalDockerHostRuntime } from '../runtime/localDockerHostRuntime.js';
import { createAgentService } from '../services/agentService.js';
import { createApprovalService } from '../services/approvalService.js';
import { createArtifactService } from '../services/artifactService.js';
import { createAuthService } from '../services/authService.js';
import { createEventService } from '../services/eventService.js';
import { createFileAssetService } from '../services/fileAssetService.js';
import { createHostRuntimeService } from '../services/hostRuntimeService.js';
import { createMessageService } from '../services/messageService.js';
import { createSessionService } from '../services/sessionService.js';
import { createTaskService } from '../services/taskService.js';

export type AppDependencyOptions = {
  hostRuntime?: HostRuntime;
};

export function createAppDependencies(config: AppConfig = loadConfig(), options: AppDependencyOptions = {}) {
  const store = new MemoryStore();
  const stream = new StreamHub();
  const agentService = createAgentService(store);
  const sessionService = createSessionService(store);
  const fileAssetService = createFileAssetService(store);
  const hostRuntime = options.hostRuntime ?? new LocalDockerHostRuntime();
  const hostRuntimeService = createHostRuntimeService({
    store,
    config,
    hostRuntime,
  });
  const orchestrator = createAgentOrchestrator({
    store,
    stream,
    config,
    hostRuntimeService,
    sessionService,
    fileService: fileAssetService,
  });

  return {
    config,
    orchestrator,
    store,
    stream,
    services: {
      agents: agentService,
      approvals: createApprovalService(store, stream),
      artifacts: createArtifactService(store, stream, fileAssetService),
      auth: createAuthService(store),
      events: createEventService(store, stream),
      files: fileAssetService,
      hostRuntime: hostRuntimeService,
      messages: createMessageService(store, stream, orchestrator, sessionService, fileAssetService),
      sessions: sessionService,
      tasks: createTaskService(store, stream, config),
    },
  };
}

export type AppDependencies = ReturnType<typeof createAppDependencies>;
