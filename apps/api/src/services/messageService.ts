import type { Message, Task } from '@xuanzhi/shared/protocol';

import type { MemoryStore } from '../repositories/memoryStore.js';
import type { StreamHub } from '../realtime/streamHub.js';
import type { AgentOrchestrator } from '../runtime/agentOrchestrator.js';
import type { FileAssetService } from './fileAssetService.js';
import { toolCallToPlanStep } from './sessionService.js';
import type { SessionService } from './sessionService.js';
import { SidecarClient } from '../runtime/sidecarClient.js';

export function createMessageService(
  store: MemoryStore,
  stream: StreamHub,
  orchestrator: AgentOrchestrator,
  sessionService?: SessionService,
  fileService?: FileAssetService,
) {
  const agentRunQueues = new Map<string, Promise<void>>();

  function titleFromMessage(content: string) {
    return content.trim().replace(/\s+/g, ' ').slice(0, 28);
  }

  function isDefaultConversationTitle(title: string) {
    return /^新对话(?:\s\([a-zA-Z0-9-]{8}\))?$/.test(title.trim());
  }

  const handleRuntimeFailure = (task: Task, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    const assistantMessage = store.addMessage({
      userId: task.userId,
      taskId: task.id,
      role: 'assistant',
      content: 'Agent 运行失败，请稍后重试。',
    });
    stream.broadcast(task.id, { type: 'message.created', data: assistantMessage });

    const updated = store.updateTaskStatus(task.id, 'failed');
    if (updated) {
      stream.broadcast(task.id, { type: 'task.updated', data: updated });
    }

    const event = store.addEvent({
      userId: task.userId,
      taskId: task.id,
      type: 'agent.error',
      title: 'Agent 运行失败',
      message,
      status: 'error',
    });
    stream.broadcast(task.id, { type: 'agent.event.created', data: event });
  };

  const runAgent = (task: Task, queueKey: string, handler: () => Promise<void> | void) => {
    const previous = agentRunQueues.get(queueKey) ?? Promise.resolve();
    const execution = previous
      .catch(() => undefined)
      .then(() => handler());
    const tracked = execution
      .catch((error) => handleRuntimeFailure(task, error))
      .finally(() => {
        if (agentRunQueues.get(queueKey) === tracked) {
          agentRunQueues.delete(queueKey);
        }
      });
    agentRunQueues.set(queueKey, tracked);
  };

  function findLastAssistantIndex(messages: Array<{ role: Message['role'] }>) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === 'assistant') return index;
    }
    return -1;
  }

  function messageTime(message: Message) {
    const parsed = Date.parse(message.createdAt);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function normalizeMessageContent(content: string) {
    return content.trim().replace(/\s+/g, ' ');
  }

  function sameContextFiles(left?: string[], right?: string[]) {
    const normalize = (values?: string[]) => [...(values ?? [])].sort().join('\n');
    return normalize(left) === normalize(right);
  }

  function findRecentDuplicateUserMessage(messages: Message[], input: {
    content: string;
    contextFileIds?: string[];
  }) {
    const normalizedContent = normalizeMessageContent(input.content);
    const now = Date.now();
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]!;
      if (message.role !== 'user') continue;
      const ageMs = now - messageTime(message);
      if (ageMs > 3_000) return undefined;
      if (
        normalizeMessageContent(message.content) === normalizedContent
        && sameContextFiles(message.contextFileIds, input.contextFileIds)
      ) {
        return message;
      }
    }
    return undefined;
  }

  function hasStreamingAssistant(messages: Message[]) {
    return messages.some((message) => message.role === 'assistant' && message.status === 'streaming');
  }

  function sortMessagesForDisplay(messages: Message[]) {
    const baseOrder = messages
      .map((message, index) => ({ message, index }))
      .sort((left, right) => {
        const timeDelta = messageTime(left.message) - messageTime(right.message);
        return timeDelta || left.index - right.index;
      });
    const baseRank = new Map(baseOrder.map((item, index) => [item.message.id, index]));
    const byId = new Map(messages.map((message) => [message.id, message]));
    const childrenByParent = new Map<string, Message[]>();
    const incomingCount = new Map(messages.map((message) => [message.id, 0]));

    for (const message of messages) {
      if (!message.parentMessageId || !byId.has(message.parentMessageId)) {
        continue;
      }
      childrenByParent.set(message.parentMessageId, [
        ...(childrenByParent.get(message.parentMessageId) ?? []),
        message,
      ]);
      incomingCount.set(message.id, (incomingCount.get(message.id) ?? 0) + 1);
    }

    const sorted: Message[] = [];
    const ready = baseOrder
      .map((item) => item.message)
      .filter((message) => (incomingCount.get(message.id) ?? 0) === 0);

    while (ready.length > 0) {
      ready.sort((left, right) => (baseRank.get(left.id) ?? 0) - (baseRank.get(right.id) ?? 0));
      const message = ready.shift()!;
      sorted.push(message);

      for (const child of childrenByParent.get(message.id) ?? []) {
        const nextCount = (incomingCount.get(child.id) ?? 0) - 1;
        incomingCount.set(child.id, nextCount);
        if (nextCount === 0) {
          ready.push(child);
        }
      }
    }

    if (sorted.length !== messages.length) {
      const emitted = new Set(sorted.map((message) => message.id));
      for (const item of baseOrder) {
        if (!emitted.has(item.message.id)) {
          sorted.push(item.message);
        }
      }
    }

    return sorted;
  }

  function mergeMessages(diskMessages: Message[], localMessages: Message[]) {
    const merged: Message[] = [];
    const seenIds = new Set<string>();
    const seenMirrors = new Set<string>();

    const mirrorWindowMs = 10 * 60_000;
    const normalizeContent = (content: string) => content.trim().replace(/\s+/g, ' ');
    const mirrorKey = (message: Message) => `${message.role}:${normalizeContent(message.content)}`;
    const idAliases = new Map<string, string>();
    const canonicalId = (id: string | undefined) => {
      if (!id) return undefined;
      let current = id;
      const visited = new Set<string>();
      while (idAliases.has(current) && !visited.has(current)) {
        visited.add(current);
        current = idAliases.get(current)!;
      }
      return current;
    };
    const canonicalParentId = (message: Message) => canonicalId(message.parentMessageId);
    const planStepCount = (message: Message) => message.planSteps?.length ?? 0;
    const toolCallCount = (message: Message) => message.toolCalls?.length ?? 0;
    const withinMirrorWindow = (left: Message, right: Message) => {
      const leftMs = Date.parse(left.createdAt);
      const rightMs = Date.parse(right.createdAt);
      if (!Number.isFinite(leftMs) || !Number.isFinite(rightMs)) {
        return false;
      }
      return Math.abs(leftMs - rightMs) <= mirrorWindowMs;
    };
    const hasRuntimeState = (message: Message) => (
      message.status === 'streaming'
      || planStepCount(message) > 0
      || toolCallCount(message) > 0
    );
    const isParentlessAssistantMirror = (candidate: Message, message: Message) => {
      if (candidate.role !== 'assistant' || message.role !== 'assistant') return false;
      const candidateParent = canonicalParentId(candidate);
      const messageParent = canonicalParentId(message);
      if (!candidateParent && !messageParent) return false;
      if (candidateParent && messageParent) return candidateParent === messageParent;

      const parented = candidateParent ? candidate : message;
      const orphan = candidateParent ? message : candidate;
      if (!hasRuntimeState(parented)) return false;
      if (!orphan.content.trim()) return false;
      if (mirrorKey(parented) === mirrorKey(orphan)) return true;
      return withinMirrorWindow(parented, orphan);
    };
    const mergeMirroredMessage = (current: Message, next: Message): Message => {
      const parentMessageId = canonicalId(current.parentMessageId ?? next.parentMessageId);
      if (
        toolCallCount(next) > toolCallCount(current)
        || (toolCallCount(next) === toolCallCount(current) && planStepCount(next) > planStepCount(current))
      ) {
        const mergedContent = current.content.trim() ? current.content : next.content;
        return {
          ...next,
          id: current.id,
          content: mergedContent,
          createdAt: current.createdAt,
          parentMessageId,
        };
      }

      if (
        (toolCallCount(current) > 0 && toolCallCount(next) === 0)
        || (planStepCount(current) > 0 && planStepCount(next) === 0)
      ) {
        const nextIsPureFinalAnswer = next.status === 'completed'
          && toolCallCount(next) === 0
          && planStepCount(next) === 0
          && next.content.trim();
        const merged = nextIsPureFinalAnswer
          ? { ...current, status: next.status, content: next.content }
          : current.content.trim() ? current : { ...current, content: next.content };
        return parentMessageId ? { ...merged, parentMessageId } : merged;
      }

      const merged = current.status === 'streaming' && next.status === 'completed'
        ? { ...current, status: next.status, content: next.content.trim() ? next.content : current.content }
        : current;
      return parentMessageId ? { ...merged, parentMessageId } : merged;
    };
    const rewriteParentAliases = (messages: Message[]) => messages.map((message) => {
      const parentMessageId = canonicalId(message.parentMessageId);
      if (!parentMessageId || parentMessageId === message.parentMessageId) return message;
      return { ...message, parentMessageId };
    });

    for (const message of [...localMessages, ...diskMessages]) {
      if (seenIds.has(message.id)) {
        continue;
      }

      const key = mirrorKey(message);
      const createdAtMs = Date.parse(message.createdAt);
      const parentMirroredIndex = message.role === 'assistant' && canonicalParentId(message)
        ? merged.findIndex((candidate) => (
          candidate.role === 'assistant'
          && canonicalParentId(candidate) === canonicalParentId(message)
        ))
        : -1;
      if (parentMirroredIndex >= 0) {
        const keptId = merged[parentMirroredIndex]!.id;
        merged[parentMirroredIndex] = mergeMirroredMessage(merged[parentMirroredIndex]!, message);
        idAliases.set(message.id, keptId);
        seenIds.add(message.id);
        continue;
      }

      const orphanAssistantMirrorIndex = message.role === 'assistant'
        ? merged.findIndex((candidate) => (
          isParentlessAssistantMirror(candidate, message)
        ))
        : -1;
      if (orphanAssistantMirrorIndex >= 0) {
        const keptId = merged[orphanAssistantMirrorIndex]!.id;
        merged[orphanAssistantMirrorIndex] = mergeMirroredMessage(merged[orphanAssistantMirrorIndex]!, message);
        idAliases.set(message.id, keptId);
        seenIds.add(message.id);
        continue;
      }

      const mirroredIndex = merged.findIndex((candidate) => {
        if (mirrorKey(candidate) !== key) return false;
        if (!Number.isFinite(createdAtMs)) return true;
        return withinMirrorWindow(candidate, message);
      });

      if (mirroredIndex >= 0) {
        const keptId = merged[mirroredIndex]!.id;
        merged[mirroredIndex] = mergeMirroredMessage(merged[mirroredIndex]!, message);
        idAliases.set(message.id, keptId);
        seenIds.add(message.id);
        continue;
      }

      if (seenMirrors.has(`${key}:${message.createdAt}`)) {
        continue;
      }

      seenIds.add(message.id);
      seenMirrors.add(`${key}:${message.createdAt}`);
      merged.push(message);
    }

    return sortMessagesForDisplay(rewriteParentAliases(merged));
  }

  async function readSidecarSessionMessages(task: Task): Promise<Message[]> {
    if (!task.sessionKey) return [];
    const agent = task.agentId ? store.getAgent(task.agentId) : store.getAgentByUserId(task.userId);
    const client = agent ? SidecarClient.fromAgent(agent) : undefined;
    if (!agent || !client) return [];

    const runtimeSessionKey = task.sessionKey.replace(/^agent:[^:]+:/, 'agent:main:');
    try {
      const result = await client.listSessionMessages(runtimeSessionKey);
      return (result.messages ?? []).map((message) => ({
        id: message.id,
        userId: task.userId,
        taskId: task.id,
        role: message.role,
        content: message.content,
        parentMessageId: message.parentMessageId,
        status: message.status ?? 'completed',
        toolCalls: message.toolCalls,
        planSteps: message.toolCalls?.length ? message.toolCalls.map((toolCall) => toolCallToPlanStep(toolCall)) : undefined,
        createdAt: message.createdAt,
      }));
    } catch {
      return [];
    }
  }

  async function readRuntimeMessages(task: Task): Promise<Message[]> {
    const sidecarMessages = await readSidecarSessionMessages(task);
    if (sidecarMessages.length > 0) return sidecarMessages;
    return readOpenClawDiskMessages(task);
  }

  function readOpenClawDiskMessages(task: Task): Message[] {
    if (!sessionService || !task.sessionKey) return [];

    const agent = task.agentId ? store.getAgent(task.agentId) : store.getAgentByUserId(task.userId);
    if (!agent?.gatewayAgentId) return [];

    const sessionId = sessionService.resolveSessionId(
      agent.gatewayAgentId,
      task.sessionKey,
    );
    if (!sessionId) return [];

    const sessionMessages = sessionService.readSessionMessages(
      agent.gatewayAgentId,
      sessionId,
    );
    if (sessionMessages.length === 0) return [];

    const hasStructuredToolCalls = sessionMessages.some((sm) => sm.toolCalls?.length);
    const trajectoryPlanSteps = hasStructuredToolCalls
      ? []
      : sessionService.readSessionPlanSteps(agent.gatewayAgentId, sessionId);
    const lastAssistantIndex = findLastAssistantIndex(sessionMessages);

    return sessionMessages.map((sm, index) => {
      const structuredPlanSteps = sm.toolCalls?.length
        ? sm.toolCalls.map((toolCall) => toolCallToPlanStep(toolCall))
        : undefined;
      return {
        id: sm.id,
        userId: task.userId,
        taskId: task.id,
        role: sm.role,
        content: sm.content,
        parentMessageId: sm.parentMessageId,
        status: 'completed' as const,
        toolCalls: sm.toolCalls?.length ? sm.toolCalls : undefined,
        planSteps: structuredPlanSteps
          ?? (index === lastAssistantIndex && trajectoryPlanSteps.length > 0 ? trajectoryPlanSteps : undefined),
        createdAt: sm.createdAt,
      };
    });
  }

  return {
    async createMessage(task: Task, input: { role?: Message['role']; content: string; contextFileIds?: string[] }) {
      const role = input.role === 'assistant' || input.role === 'system' ? input.role : 'user';
      const previousMessages = mergeMessages(await readRuntimeMessages(task), store.listMessages(task.id));
      if (role === 'user') {
        const duplicate = findRecentDuplicateUserMessage(previousMessages, {
          content: input.content,
          contextFileIds: input.contextFileIds,
        });
        if (duplicate) {
          return duplicate;
        }
        if (hasStreamingAssistant(previousMessages)) {
          throw new Error('Agent 正在回复，请等待当前回复完成后再发送。');
        }
      }
      const firstUserMessage = role === 'user' && previousMessages.every((message) => message.role !== 'user');
      const shouldRenameTask = firstUserMessage && isDefaultConversationTitle(task.title);
      const activeTask = shouldRenameTask
        ? store.updateTaskTitle(task.id, titleFromMessage(input.content)) ?? task
        : task;
      if (activeTask !== task) {
        stream.broadcast(activeTask.id, { type: 'task.updated', data: activeTask });
      }

      const message = store.addMessage({
        userId: activeTask.userId,
        taskId: activeTask.id,
        role,
        content: input.content,
        contextFileIds: input.contextFileIds,
      });
      stream.broadcast(activeTask.id, { type: 'message.created', data: message });

      // Runtime dispatch is handled by AgentOrchestrator.
      if (message.role === 'user') {
        const agent = activeTask.agentId ? store.getAgent(activeTask.agentId) : store.getAgentByUserId(activeTask.userId);
        const contextText = input.contextFileIds?.length && fileService
          ? fileService.buildContextText(activeTask.userId, input.contextFileIds)
          : '';
        const runtimeContent = contextText
          ? `${message.content}\n\n---\n以下文件已加入本轮上下文：\n${contextText}`
          : message.content;
        const queueKey = agent?.workspace || agent?.id || activeTask.userId;

        if (input.contextFileIds?.length && fileService) {
          fileService.recordUsedInChat(activeTask.userId, input.contextFileIds, activeTask.id);
        }

        const isFollowup = !!agent?.gatewayAgentId || !!activeTask.sessionKey;
        runAgent(activeTask, queueKey, () => orchestrator.runAgent({
          task: activeTask,
          content: runtimeContent,
          parentMessageId: message.id,
          isFollowup,
        }));
      }

      return message;
    },

    async listMessages(taskId: string) {
      const local = store.listMessages(taskId);
      const task = store.tasks.get(taskId);
      if (!task) return local;

      const runtimeMessages = await readRuntimeMessages(task);
      return runtimeMessages.length > 0 ? mergeMessages(runtimeMessages, local) : local;
    },
  };
}

export type MessageService = ReturnType<typeof createMessageService>;
