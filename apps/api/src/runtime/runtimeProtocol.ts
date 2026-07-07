import type { MessagePlanStep, MessageToolCall } from '@xuanzhi/shared/protocol';

export type RuntimeEvent =
  | RuntimeStatusEvent
  | RuntimeTextDeltaEvent
  | RuntimeToolEvent
  | RuntimeFileEvent
  | RuntimeFinalEvent
  | RuntimeErrorEvent
  | RuntimeRawEvent;

export type RuntimeStatusEvent = {
  type: 'status';
  status?: 'pending' | 'running' | 'success' | 'error';
  text: string;
  runtimeType?: string;
  raw?: unknown;
};

export type RuntimeTextDeltaEvent = {
  type: 'text.delta';
  content: string;
  raw?: unknown;
};

export type RuntimeToolEvent = {
  type: 'tool';
  id?: string;
  name: string;
  status: 'running' | 'done' | 'error';
  arguments?: unknown;
  result?: string;
  isError?: boolean;
  raw?: unknown;
};

export type RuntimeFileEvent = {
  type: 'file.created';
  path: string;
  name?: string;
  mimeType?: string;
  sizeBytes?: number;
  raw?: unknown;
};

export type RuntimeFinalEvent = {
  type: 'final';
  ok: boolean;
  content: string;
  runtimeType?: string;
  exitCode?: number;
  planSteps?: MessagePlanStep[];
  toolCalls?: MessageToolCall[];
  raw?: unknown;
};

export type RuntimeErrorEvent = {
  type: 'error';
  message: string;
  content?: string;
  runtimeType?: string;
  exitCode?: number;
  raw?: unknown;
};

export type RuntimeRawEvent = {
  type: 'raw';
  raw: unknown;
};

export type RuntimeChatInput = {
  message: string;
  taskId: string;
  sessionKey?: string;
  agentId: string;
  userId: string;
  model?: string;
  userMessageId?: string;
  assistantMessageId?: string;
  parentMessageId?: string;
};

export type RuntimeHealth = {
  ok: boolean;
  runtimeType?: string;
  protocolVersion?: number;
  workspace?: string;
  capabilities?: string[];
  raw?: unknown;
};

export type RuntimeStatus = {
  ok: boolean;
  runtimeType?: string;
  modelProvider?: string;
  model?: string | null;
  manifest?: unknown;
  capabilities?: string[];
  raw?: unknown;
};

export interface AgentRuntimeClient {
  health(timeoutMs?: number): Promise<RuntimeHealth>;
  status(timeoutMs?: number): Promise<RuntimeStatus>;
  chat(input: RuntimeChatInput, onEvent: (event: RuntimeEvent) => void): Promise<RuntimeFinalEvent>;
}

export function runtimeToolToPlanStep(tool: RuntimeToolEvent): MessagePlanStep {
  const args = tool.arguments && typeof tool.arguments === 'object'
    ? tool.arguments as Record<string, unknown>
    : {};
  const detail = typeof args.command === 'string'
    ? args.command
    : typeof args.path === 'string'
      ? args.path
      : typeof args.query === 'string'
        ? args.query
        : '';

  return {
    id: tool.id || `tool-${tool.name}`,
    text: detail ? `${tool.name}: ${detail}` : tool.name,
    status: tool.status === 'running' ? 'running' : tool.status === 'error' ? 'error' : 'done',
  };
}

export function runtimeEventToToolCall(tool: RuntimeToolEvent): MessageToolCall {
  return {
    id: tool.id || `tool-${tool.name}`,
    name: tool.name,
    arguments: tool.arguments,
    result: tool.result,
    isError: tool.isError,
    status: tool.status,
  };
}
