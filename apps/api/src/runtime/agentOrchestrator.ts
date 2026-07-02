import type { MessagePlanStep, MessageStatus, MessageToolCall, Task } from '@xuanzhi/shared/protocol';

import type { AppConfig } from '../config/env.js';
import type { MemoryStore } from '../repositories/memoryStore.js';
import type { StreamHub } from '../realtime/streamHub.js';
import type { FileAssetService } from '../services/fileAssetService.js';
import type { SessionService } from '../services/sessionService.js';
import { getOpenClawClient } from '../agents/openclawClient.js';
import { runOpenClawSession } from '../agents/agentRunner.js';
import { SidecarClient } from './sidecarClient.js';

export type AgentRunInput = {
  task: Task;
  content: string;
  parentMessageId?: string;
  isFollowup?: boolean;
};

export type AgentOrchestrator = ReturnType<typeof createAgentOrchestrator>;

export function createAgentOrchestrator(input: {
  store: MemoryStore;
  stream: StreamHub;
  config: AppConfig;
  fileService?: FileAssetService;
  sessionService?: SessionService;
}) {
  const { store, stream, config, fileService, sessionService } = input;

  function publishTaskStatus(task: Task, status: Task['status']) {
    const updated = store.updateTaskStatus(task.id, status);
    if (updated) {
      stream.broadcast(task.id, { type: 'task.updated', data: updated });
    }
  }

  function publishEvent(task: Task, event: {
    type: string;
    title: string;
    status: 'pending' | 'running' | 'success' | 'error' | 'waiting';
    message?: string;
    payload?: unknown;
  }) {
    const created = store.addEvent({
      userId: task.userId,
      taskId: task.id,
      ...event,
    });
    stream.broadcast(task.id, { type: 'agent.event.created', data: created });
    return created;
  }

  function resolveAgent(task: Task) {
    return task.agentId ? store.getAgent(task.agentId) : store.getAgentByUserId(task.userId);
  }

  function shouldUseSidecar(task: Task) {
    const agent = resolveAgent(task);
    return Boolean(
      agent?.runtimeType === 'sidecar'
      || agent?.sidecarUrl?.trim()
      || config.runtime.defaultType === 'sidecar'
      || config.runtime.sidecarUrl,
    );
  }

  function sidecarToolCallsToPlanSteps(toolCalls: MessageToolCall[]): MessagePlanStep[] {
    return toolCalls.map((toolCall) => {
      const args = toolCall.arguments && typeof toolCall.arguments === 'object'
        ? toolCall.arguments as Record<string, unknown>
        : {};
      const detail = typeof args.command === 'string'
        ? args.command
        : typeof args.path === 'string'
          ? args.path
          : typeof args.query === 'string'
            ? args.query
            : '';
      return {
        id: toolCall.id,
        text: detail ? `${toolCall.name}: ${detail}` : toolCall.name,
        status: toolCall.status,
      };
    });
  }

  function buildSidecarPlanSteps(input: {
    resultPlanSteps?: MessagePlanStep[];
    toolCalls?: MessageToolCall[];
    exitCode?: number;
  }): MessagePlanStep[] {
    if (input.resultPlanSteps?.length) {
      return input.resultPlanSteps;
    }
    if (input.toolCalls?.length) {
      return sidecarToolCallsToPlanSteps(input.toolCalls);
    }
    return [
      { id: 'sidecar-dispatch', text: '任务已发送到 Agent 容器', status: 'done' },
      {
        id: 'sidecar-runtime',
        text: 'Agent 容器已完成模型与工具运行',
        status: input.exitCode && input.exitCode !== 0 ? 'error' : 'done',
      },
    ];
  }

  async function runViaSidecar({ task, content, parentMessageId }: AgentRunInput) {
    const agent = resolveAgent(task);
    if (!agent) {
      throw new Error(`User ${task.userId} has no agent configured`);
    }

    const client = SidecarClient.fromAgent(
      agent,
      config.runtime.sidecarUrl,
      config.runtime.sidecarRequestTimeoutMs,
    );
    if (!client) {
      throw new Error('Agent sidecar URL is not configured');
    }
    const sidecarAgentId = agent.gatewayAgentId || 'main';

    publishTaskStatus(task, 'running');
    store.updateAgentStatus(agent.id, 'running');
    publishEvent(task, {
      type: 'runtime.sidecar.dispatching',
      title: '任务正在发送到 Agent 容器',
      status: 'running',
      payload: {
        agentId: agent.id,
        sidecarUrl: agent.sidecarUrl ?? config.runtime.sidecarUrl,
      },
    });

    try {
      void client.status(1_500).then((status) => {
        publishEvent(task, {
          type: 'runtime.sidecar.status',
          title: 'Agent 容器状态已确认',
          status: 'success',
          payload: status,
        });
      }).catch(() => undefined);

      const result = await client.chat({
        message: content,
        taskId: task.id,
        sessionKey: task.sessionKey,
        agentId: sidecarAgentId,
        userId: task.userId,
        model: agent.model ?? config.modelProvider.model,
      });

      if (!result.ok) {
        throw new Error(result.error || result.stderr || 'Agent sidecar returned an error');
      }

      const assistantContent = result.output || result.content || result.message || '';
      const planSteps = buildSidecarPlanSteps({
        resultPlanSteps: result.planSteps,
        toolCalls: result.toolCalls,
        exitCode: result.exitCode,
      });
      const assistantMessage = store.addMessage({
        userId: task.userId,
        taskId: task.id,
        role: 'assistant',
        content: assistantContent || 'Agent 容器已完成执行，但没有返回文本内容。',
        parentMessageId,
        status: 'completed' as MessageStatus,
        toolCalls: result.toolCalls?.length ? result.toolCalls : undefined,
        planSteps,
      });
      stream.broadcast(task.id, { type: 'message.created', data: assistantMessage });

      publishEvent(task, {
        type: 'runtime.sidecar.completed',
        title: 'Agent 容器执行完成',
        status: 'success',
        payload: {
          runtimeType: result.runtimeType,
          exitCode: result.exitCode,
        },
      });
      publishTaskStatus(task, 'completed');
      store.updateAgentStatus(agent.id, 'idle');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      publishEvent(task, {
        type: 'runtime.sidecar.failed',
        title: 'Agent 容器执行失败',
        status: 'error',
        message,
      });
      publishTaskStatus(task, 'failed');
      store.updateAgentStatus(agent.id, 'error');
      throw error;
    }
  }

  async function runViaLegacyOpenClaw(input: AgentRunInput) {
    const client = getOpenClawClient();
    if (!client.isConnected()) {
      await client.connect();
    }
    return runOpenClawSession(
      input.task,
      input.content,
      store,
      stream,
      fileService,
      input.isFollowup,
      input.parentMessageId,
      sessionService,
    );
  }

  return {
    resolveMode(task: Task) {
      return shouldUseSidecar(task) ? 'sidecar' : 'legacy-openclaw';
    },

    async runAgent(input: AgentRunInput) {
      if (shouldUseSidecar(input.task)) {
        return runViaSidecar(input);
      }
      return runViaLegacyOpenClaw(input);
    },
  };
}
