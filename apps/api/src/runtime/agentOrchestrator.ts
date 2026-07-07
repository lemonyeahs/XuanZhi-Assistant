import type { MessagePlanStep, MessageStatus, MessageToolCall, Task } from '@xuanzhi/shared/protocol';

import type { AppConfig } from '../config/env.js';
import type { MemoryStore } from '../repositories/memoryStore.js';
import type { StreamHub } from '../realtime/streamHub.js';
import type { FileAssetService } from '../services/fileAssetService.js';
import type { HostRuntimeService } from '../services/hostRuntimeService.js';
import type { SessionService } from '../services/sessionService.js';
import { getOpenClawClient } from '../agents/openclawClient.js';
import { runOpenClawSession } from '../agents/agentRunner.js';
import { SidecarClient } from './sidecarClient.js';
import type { RuntimeEvent } from './runtimeProtocol.js';
import { runtimeEventToToolCall, runtimeToolToPlanStep } from './runtimeProtocol.js';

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
  hostRuntimeService?: HostRuntimeService;
  sessionService?: SessionService;
}) {
  const { store, stream, config, fileService, hostRuntimeService, sessionService } = input;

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
      agent
      && (
        agent.sidecarUrl?.trim()
        || config.runtime.sidecarUrl?.trim()
        || (
          config.features.runtimeContainers
          && !agent.gatewayAgentId
          && agent.templateId
          && hostRuntimeService
        )
      ),
    );
  }

  function shouldUseDedicatedContainer(agent: NonNullable<ReturnType<typeof resolveAgent>>) {
    return Boolean(
      config.features.runtimeContainers
      && !agent.gatewayAgentId
      && agent.templateId
      && hostRuntimeService
      && (agent.containerName || !config.runtime.sidecarUrl?.trim())
    );
  }

  function sidecarAgentIdForTask(task: Task, agent: NonNullable<ReturnType<typeof resolveAgent>>) {
    return agent.gatewayAgentId || agent.id;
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
      { id: 'sidecar-dispatch', text: 'Task dispatched to Agent container', status: 'done' },
      {
        id: 'sidecar-runtime',
        text: 'Agent container completed model and tool execution',
        status: input.exitCode && input.exitCode !== 0 ? 'error' : 'done',
      },
    ];
  }

  function applyRuntimeEvent(input: {
    task: Task;
    messageId: string;
    event: RuntimeEvent;
    assistantContent: string;
    planSteps: MessagePlanStep[];
    toolCalls: MessageToolCall[];
  }) {
    const { task, messageId, event } = input;
    let assistantContent = input.assistantContent;
    let planSteps = input.planSteps;
    let toolCalls = input.toolCalls;

    if (event.type === 'status') {
      const status = event.status === 'error' ? 'error' : event.status === 'success' ? 'done' : 'running';
      planSteps = buildRuntimePlanSteps(status, event.text);
      updateAssistantMessage(task, messageId, {
        content: assistantContent,
        status: 'streaming',
        planSteps,
        toolCalls: toolCalls.length ? toolCalls : undefined,
      });
    }

    if (event.type === 'text.delta') {
      assistantContent = mergeSidecarDelta(assistantContent, event.content);
      updateAssistantMessage(task, messageId, {
        content: assistantContent,
        status: 'streaming',
        planSteps: planSteps.length ? planSteps : buildRuntimePlanSteps('running'),
        toolCalls: toolCalls.length ? toolCalls : undefined,
      });
    }

    if (event.type === 'tool') {
      const toolCall = runtimeEventToToolCall(event);
      toolCalls = [
        ...toolCalls.filter((item) => item.id !== toolCall.id),
        toolCall,
      ];
      planSteps = [
        ...planSteps.filter((item) => item.id !== toolCall.id),
        runtimeToolToPlanStep(event),
      ];
      updateAssistantMessage(task, messageId, {
        content: assistantContent,
        status: 'streaming',
        planSteps,
        toolCalls,
      });
    }

    if (event.type === 'file.created') {
      publishEvent(task, {
        type: 'runtime.file.created',
        title: event.name || event.path,
        status: 'success',
        message: event.path,
        payload: event.raw ?? event,
      });
    }

    if (event.type === 'final') {
      assistantContent = event.content || assistantContent;
      planSteps = event.planSteps?.length ? finalizeRuntimePlanSteps(event.planSteps) : finalizeRuntimePlanSteps(planSteps);
      toolCalls = finalizeRuntimeToolCalls(event.toolCalls?.length ? event.toolCalls : toolCalls, 'done');
      updateAssistantMessage(task, messageId, {
        content: assistantContent || 'Agent container completed without returning text.',
        status: 'completed',
        planSteps: planSteps.length ? planSteps : buildRuntimePlanSteps('done'),
        toolCalls: toolCalls.length ? toolCalls : undefined,
      });
    }

    if (event.type === 'error') {
      toolCalls = finalizeRuntimeToolCalls(toolCalls, 'error');
      updateAssistantMessage(task, messageId, {
        content: event.content || event.message || assistantContent,
        status: 'failed',
        planSteps: buildRuntimePlanSteps('error', event.message),
        toolCalls: toolCalls.length ? toolCalls : undefined,
      });
    }

    return { assistantContent, planSteps, toolCalls };
  }

  function finalizeRuntimePlanSteps(planSteps: MessagePlanStep[]): MessagePlanStep[] {
    if (!planSteps.length) {
      return buildRuntimePlanSteps('done');
    }
    return planSteps.map((step) => (
      step.status === 'running' || step.status === 'pending'
        ? { ...step, status: 'done' as const }
        : step
    ));
  }

  function finalizeRuntimeToolCalls(
    toolCalls: MessageToolCall[],
    fallbackStatus: 'done' | 'error',
  ): MessageToolCall[] {
    return toolCalls.map((toolCall) => (
      toolCall.status === 'running'
        ? { ...toolCall, status: fallbackStatus }
        : toolCall
    ));
  }

  function buildRuntimePlanSteps(status: 'pending' | 'running' | 'done' | 'error', text?: string): MessagePlanStep[] {
    return [
      { id: 'sidecar-prepare', text: 'Agent container is prepared', status: 'done' },
      { id: 'sidecar-start', text: 'Agent container is healthy', status: 'done' },
      {
        id: 'sidecar-runtime',
        text: text || (
          status === 'done'
            ? 'Agent container completed model and tool execution'
            : status === 'error'
              ? 'Agent container execution failed'
              : 'Agent container is running model and tools'
        ),
        status,
      },
    ];
  }

  function humanizeRuntimeError(message: string) {
    if (/timeout|aborted|abort|request was aborted/i.test(message)) {
      return 'Agent 响应超时或被模型服务中断。已保留能够获取到的执行结果；你可以重试，或把任务拆成更短的问题。';
    }
    return message || 'Agent 运行失败，请稍后重试。';
  }

  async function ensureAgentRuntimeReady(input: {
    task: Task;
    agentId: string;
    messageId: string;
    needsDedicatedContainer: boolean;
  }) {
    if (!input.needsDedicatedContainer || !hostRuntimeService) {
      updateAssistantMessage(input.task, input.messageId, {
        status: 'streaming',
        planSteps: [
          { id: 'sidecar-prepare', text: 'Using shared Agent runtime', status: 'done' },
          { id: 'sidecar-start', text: 'Shared runtime is available', status: 'done' },
          { id: 'sidecar-runtime', text: 'Waiting for Agent response', status: 'pending' },
        ],
      });
      return resolveAgent(input.task);
    }

    updateAssistantMessage(input.task, input.messageId, {
      status: 'streaming',
      planSteps: [
        { id: 'sidecar-prepare', text: 'Preparing Agent container and workspace', status: 'running' },
        { id: 'sidecar-start', text: 'Waiting for Agent container to start', status: 'pending' },
        { id: 'sidecar-runtime', text: 'Waiting for Agent response', status: 'pending' },
      ],
    });
    publishEvent(input.task, {
      type: 'runtime.container.preparing',
      title: 'Preparing Agent container',
      status: 'running',
      payload: { agentId: input.agentId },
    });

    const currentAgent = resolveAgent(input.task);
    let needsPrepare = !currentAgent?.containerName;
    if (currentAgent?.containerName) {
      const status = await hostRuntimeService.inspectAgentContainer(input.agentId).catch(() => ({
        exists: false,
        running: false,
        containerName: currentAgent.containerName ?? '',
      }));
      needsPrepare = !status.exists;
    }

    const prepared = needsPrepare
      ? await hostRuntimeService.prepareAgentContainer(input.agentId)
      : currentAgent;

    updateAssistantMessage(input.task, input.messageId, {
      status: 'streaming',
      planSteps: [
        { id: 'sidecar-prepare', text: 'Agent container and workspace are ready', status: 'done' },
        { id: 'sidecar-start', text: 'Starting Agent container and checking health', status: 'running' },
        { id: 'sidecar-runtime', text: 'Waiting for Agent response', status: 'pending' },
      ],
    });
    publishEvent(input.task, {
      type: 'runtime.container.starting',
      title: 'Starting Agent container',
      status: 'running',
      payload: {
        agentId: input.agentId,
        containerName: prepared?.containerName,
      },
    });

    const started = await hostRuntimeService.startAgentContainer(input.agentId);
    updateAssistantMessage(input.task, input.messageId, {
      status: 'streaming',
      planSteps: [
        { id: 'sidecar-prepare', text: 'Agent container and workspace are ready', status: 'done' },
        { id: 'sidecar-start', text: 'Agent container is healthy', status: 'done' },
        { id: 'sidecar-runtime', text: 'Agent is running model and tools', status: 'running' },
      ],
    });
    publishEvent(input.task, {
      type: 'runtime.container.ready',
      title: 'Agent container is ready',
      status: 'success',
      payload: {
        agentId: input.agentId,
        containerName: started.containerName,
        sidecarUrl: started.sidecarUrl ?? started.sidecarInternalUrl,
      },
    });
    return started;
  }

  function updateAssistantMessage(task: Task, messageId: string, input: {
    content?: string;
    status?: MessageStatus;
    planSteps?: MessagePlanStep[];
    toolCalls?: MessageToolCall[];
  }) {
    const current = store.listMessages(task.id).find((message) => message.id === messageId);
    if (
      current
      && (current.status === 'completed' || current.status === 'failed')
      && input.status === 'streaming'
    ) {
      return current;
    }
    const updated = store.updateMessage(task.id, messageId, input);
    if (updated) {
      stream.broadcast(task.id, { type: 'message.updated', data: updated });
    }
    return updated;
  }

  function mergeSidecarDelta(current: string, next: string) {
    if (!next) return current;
    if (!current) return next;
    if (next.startsWith(current)) return next;
    if (current.endsWith(next)) return current;
    if (current.includes(next)) return current;

    const normalizedCurrent = current.trim();
    const normalizedNext = next.trim();
    if (normalizedCurrent && normalizedNext) {
      if (normalizedNext.startsWith(normalizedCurrent)) {
        return next;
      }
      if (normalizedCurrent.endsWith(normalizedNext) || normalizedCurrent.includes(normalizedNext)) {
        return current;
      }
    }

    const maxOverlap = Math.min(current.length, next.length);
    for (let size = maxOverlap; size > 0; size -= 1) {
      if (current.slice(-size) === next.slice(0, size)) {
        return `${current}${next.slice(size)}`;
      }
    }

    const bestSuffixOverlap = findLargestNormalizedSuffixOverlap(current, next);
    if (bestSuffixOverlap > 0) {
      return `${current}${next.slice(bestSuffixOverlap)}`;
    }

    return `${current}${next}`;
  }

  function findLargestNormalizedSuffixOverlap(current: string, next: string) {
    const maxOverlap = Math.min(current.length, next.length);
    const minimumUsefulOverlap = 24;
    for (let size = maxOverlap; size >= minimumUsefulOverlap; size -= 1) {
      if (current.slice(-size).trim() === next.slice(0, size).trim()) {
        return size;
      }
    }
    return 0;
  }

  function chunkText(text: string) {
    const chunks: string[] = [];
    let offset = 0;
    while (offset < text.length) {
      const nextBreak = text.indexOf('\n', offset);
      const targetSize = text.length > 1_200 ? 160 : 80;
      const nextOffset = nextBreak >= offset && nextBreak - offset <= targetSize * 2
        ? nextBreak + 1
        : offset + targetSize;
      chunks.push(text.slice(offset, nextOffset));
      offset = nextOffset;
    }
    return chunks.length ? chunks : [text];
  }

  async function replaySidecarText(
    task: Task,
    messageId: string,
    content: string,
    planSteps: MessagePlanStep[],
    toolCalls?: MessageToolCall[],
  ) {
    if (!content) {
      updateAssistantMessage(task, messageId, {
        content: 'Agent container completed without returning text.',
        status: 'completed',
        planSteps,
        toolCalls,
      });
      return;
    }

    let streamed = '';
    for (const chunk of chunkText(content)) {
      streamed += chunk;
      updateAssistantMessage(task, messageId, {
        content: streamed,
        status: 'streaming',
        planSteps,
        toolCalls,
      });
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    updateAssistantMessage(task, messageId, {
      content,
      status: 'completed',
      planSteps,
      toolCalls,
    });
  }

  async function runViaSidecar({ task, content, parentMessageId }: AgentRunInput) {
    const agent = resolveAgent(task);
    if (!agent) {
      throw new Error(`User ${task.userId} has no agent configured`);
    }

    publishTaskStatus(task, 'running');
    store.updateAgentStatus(agent.id, 'running');

    const assistantMessage = store.addMessage({
      userId: task.userId,
      taskId: task.id,
      role: 'assistant',
      content: '',
      parentMessageId,
      status: 'streaming' as MessageStatus,
      planSteps: [
        { id: 'sidecar-prepare', text: 'Preparing Agent runtime', status: 'running' },
        { id: 'sidecar-start', text: 'Waiting for Agent runtime health check', status: 'pending' },
        { id: 'sidecar-runtime', text: 'Waiting for Agent response', status: 'pending' },
      ],
    });
    stream.broadcast(task.id, { type: 'message.created', data: assistantMessage });

    publishEvent(task, {
      type: 'runtime.sidecar.dispatching',
      title: 'Task is being dispatched to Agent container',
      status: 'running',
      payload: {
        agentId: agent.id,
        sidecarUrl: agent.sidecarUrl ?? config.runtime.sidecarUrl,
      },
    });

    let assistantContent = '';
    let planSteps: MessagePlanStep[] = [];
    let toolCalls: MessageToolCall[] = [];

    try {
      const readyAgent = await ensureAgentRuntimeReady({
        task,
        agentId: agent.id,
        messageId: assistantMessage.id,
        needsDedicatedContainer: shouldUseDedicatedContainer(agent),
      }) ?? agent;
      const client = SidecarClient.fromAgent(
        readyAgent,
        config.runtime.sidecarUrl,
        config.runtime.sidecarRequestTimeoutMs,
      );
      if (!client) {
        throw new Error('Agent sidecar URL is not configured');
      }
      const sidecarAgentId = sidecarAgentIdForTask(task, readyAgent);

      void client.status(1_500).then((status) => {
        updateAssistantMessage(task, assistantMessage.id, {
          status: 'streaming',
          planSteps: [
            { id: 'sidecar-prepare', text: 'Agent container and workspace are ready', status: 'done' },
            { id: 'sidecar-start', text: 'Agent runtime health confirmed', status: 'done' },
            { id: 'sidecar-runtime', text: 'Agent container is running model and tools', status: 'running' },
          ],
        });
        publishEvent(task, {
          type: 'runtime.sidecar.status',
          title: 'Agent container status confirmed',
          status: 'success',
          payload: status,
        });
      }).catch(() => undefined);

      const result = await client.chat(
        {
          message: content,
          taskId: task.id,
          sessionKey: task.sessionKey,
          agentId: sidecarAgentId,
          userId: task.userId,
          model: readyAgent.model ?? config.modelProvider.model,
          userMessageId: parentMessageId,
          assistantMessageId: assistantMessage.id,
          parentMessageId,
        },
        (event) => {
          const next = applyRuntimeEvent({
            task,
            messageId: assistantMessage.id,
            event,
            assistantContent,
            planSteps,
            toolCalls,
          });
          assistantContent = next.assistantContent;
          planSteps = next.planSteps;
          toolCalls = next.toolCalls;
        },
      );

      if (!result.ok) {
        throw new Error('Agent sidecar returned an error');
      }

      publishEvent(task, {
        type: 'runtime.sidecar.completed',
        title: 'Agent container execution completed',
        status: 'success',
        payload: {
          runtimeType: result.runtimeType,
          exitCode: result.exitCode,
        },
      });
      publishTaskStatus(task, 'completed');
      store.updateAgentStatus(agent.id, 'idle');
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : String(error);
      const message = humanizeRuntimeError(rawMessage);
      const hasPartialResult = Boolean(assistantContent.trim() || toolCalls.length || planSteps.some((step) => step.status === 'done'));
      updateAssistantMessage(task, assistantMessage.id, {
        content: hasPartialResult
          ? `${assistantContent.trim() || 'Agent 已执行部分步骤，但没有返回完整文本。'}\n\n（${message}）`
          : message,
        status: hasPartialResult ? 'completed' : 'failed',
        planSteps: hasPartialResult
          ? finalizeRuntimePlanSteps(planSteps.length ? planSteps : buildRuntimePlanSteps('done', 'Agent execution was interrupted after partial progress'))
          : [
              { id: 'sidecar-prepare', text: 'Agent runtime preparation completed', status: 'done' },
              { id: 'sidecar-start', text: 'Agent runtime health check completed', status: 'done' },
              { id: 'sidecar-runtime', text: 'Agent container execution failed', status: 'error' },
            ],
        toolCalls: toolCalls.length ? finalizeRuntimeToolCalls(toolCalls, hasPartialResult ? 'done' : 'error') : undefined,
      });
      publishEvent(task, {
        type: 'runtime.sidecar.failed',
        title: 'Agent container execution failed',
        status: 'error',
        message,
      });
      publishTaskStatus(task, hasPartialResult ? 'completed' : 'failed');
      store.updateAgentStatus(agent.id, hasPartialResult ? 'idle' : 'error');
      if (!hasPartialResult) {
        throw error;
      }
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
