import type { Agent, MessagePlanStep, MessageToolCall, SessionInfo, SessionMessage } from '@xuanzhi/shared/protocol';
import type {
  AgentRuntimeClient,
  RuntimeChatInput,
  RuntimeEvent,
  RuntimeFinalEvent,
  RuntimeHealth,
  RuntimeStatus,
} from './runtimeProtocol.js';

export type SidecarHealth = {
  ok: boolean;
  runtimeType?: string;
  sidecarProtocolVersion?: number;
  workspace?: string;
  gatewayUrl?: string;
  capabilities?: string[];
};

export type SidecarStatus = {
  ok: boolean;
  runtimeType?: string;
  modelProvider?: string;
  model?: string | null;
  manifest?: unknown;
  sidecarProtocolVersion?: number;
  capabilities?: string[];
};

export type SidecarChatResult = {
  ok: boolean;
  runtimeType?: string;
  output?: string;
  message?: string;
  content?: string;
  stderr?: string;
  error?: string;
  exitCode?: number;
  planSteps?: MessagePlanStep[];
  toolCalls?: MessageToolCall[];
};

export type SidecarChatStreamEvent =
  | {
      type: 'status';
      status?: 'pending' | 'running' | 'success' | 'error';
      text?: string;
      runtimeType?: string;
    }
  | {
      type: 'delta';
      content?: string;
      text?: string;
      raw?: string;
    }
  | {
      type: 'raw';
      raw?: string;
    }
  | {
      type: 'tool';
      id?: string;
      name?: string;
      status?: 'running' | 'done' | 'error';
      arguments?: unknown;
      result?: string;
      isError?: boolean;
      raw?: unknown;
    }
  | {
      type: 'file.created';
      path?: string;
      name?: string;
      mimeType?: string;
      sizeBytes?: number;
      raw?: unknown;
    }
  | ({
      type: 'final';
    } & SidecarChatResult)
  | ({
      type: 'error';
    } & Partial<SidecarChatResult>);

export type SidecarChatInput = RuntimeChatInput;

export type SidecarProfileFile = {
  name: string;
  content: string;
  available?: boolean;
  error?: string;
};

export type SidecarWorkspaceFile = {
  path: string;
  logicalPath?: string;
  name: string;
  content?: string;
  contentBase64?: string;
  encoding?: 'utf8' | 'base64';
  mimeType?: string;
  sizeBytes?: number;
  mtimeMs?: number;
};

export type SidecarWorkspaceFileEntry = {
  path: string;
  logicalPath?: string;
  name: string;
  sizeBytes?: number;
  mtimeMs?: number;
};

export type SidecarConfigureInput = {
  agentId: string;
  templateId?: string;
  profile?: Agent['profile'];
  model?: {
    provider?: string;
    baseUrl?: string;
    name?: string;
  };
  files?: SidecarProfileFile[];
};

export type SidecarSkill = {
  slug: string;
  name: string;
  version: string;
  summary?: string;
  category?: string;
  enabled?: boolean;
  installedAt?: string;
  updatedAt?: string;
};

export type SidecarExtension = {
  slug: string;
  kind: 'plugin' | 'tool';
  name: string;
  version: string;
  summary?: string;
  description?: string;
  tags?: string[];
  entry?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  permissions?: Array<{ scope: string; reason: string; required?: boolean }>;
  confirmation?: {
    required: boolean;
    reason?: string;
    riskLevel?: 'low' | 'medium' | 'high';
    actions?: string[];
  };
  runtime?: {
    executor?: string;
    implemented?: boolean;
    entrypoint?: string;
  };
  enabled?: boolean;
  registeredAt?: string;
  updatedAt?: string;
};

export type SidecarBundle = {
  slug: string;
  name: string;
  version: string;
  summary?: string;
  description?: string;
  tags?: string[];
  category?: string;
  useWhen?: string[];
  dependencies?: {
    skills?: string[];
    tools?: string[];
    plugins?: string[];
  };
  workflow?: string[];
  outputs?: string[];
  installMode?: 'template';
  enabled?: boolean;
  installedAt?: string;
  updatedAt?: string;
};

export type SidecarBundleDependencyStatus =
  | 'already-installed'
  | 'already-registered'
  | 'disabled'
  | 'missing'
  | 'not-implemented'
  | 'requires-confirmation'
  | 'failed';

export type SidecarBundleDependencyResult = {
  kind: 'skill' | 'tool' | 'plugin';
  slug: string;
  status: SidecarBundleDependencyStatus;
  name?: string;
  riskLevel?: 'low' | 'medium' | 'high';
  permissions?: Array<{ scope: string; reason: string; required?: boolean }>;
  reason?: string;
  message?: string;
};

export type SidecarSession = SessionInfo & {
  runtimeSessionKey?: string;
};

export type SidecarInstallSkillInput = {
  slug: string;
  name: string;
  version: string;
  category: string;
  summary: string;
  skillMarkdown: string;
};

export type SidecarModelConfigInput = {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
};

export type SidecarInitializeResult = {
  ok: boolean;
  initialized: boolean;
  workspace?: string;
  agentId?: string;
  templateId?: string;
  profileHash?: string;
  writtenFiles?: string[];
  sessionKey?: string;
  initializedAt?: string | null;
  runtimeCheck?: unknown;
};

export class SidecarClient implements AgentRuntimeClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 30_000,
  ) {}

  static fromAgent(agent: Agent, fallbackUrl?: string, timeoutMs?: number) {
    const baseUrl = agent.sidecarUrl?.trim() || fallbackUrl?.trim();
    if (!baseUrl) {
      return undefined;
    }
    return new SidecarClient(baseUrl, timeoutMs);
  }

  async health(timeoutMs?: number): Promise<RuntimeHealth> {
    const health = await this.request<SidecarHealth>('GET', '/health', undefined, timeoutMs);
    return {
      ok: health.ok,
      runtimeType: health.runtimeType,
      protocolVersion: health.sidecarProtocolVersion,
      workspace: health.workspace,
      capabilities: health.capabilities,
      raw: health,
    };
  }

  async status(timeoutMs?: number): Promise<RuntimeStatus> {
    const status = await this.request<SidecarStatus>('GET', '/agent/status', undefined, timeoutMs);
    return {
      ok: status.ok,
      runtimeType: status.runtimeType,
      modelProvider: status.modelProvider,
      model: status.model,
      manifest: status.manifest,
      capabilities: status.capabilities,
      raw: status,
    };
  }

  async chat(input: RuntimeChatInput, onEvent: (event: RuntimeEvent) => void): Promise<RuntimeFinalEvent> {
    const final = await this.chatStream(input, (event) => onEvent(normalizeSidecarEvent(event)));
    return normalizeSidecarFinal(final);
  }

  async chatOnce(input: SidecarChatInput) {
    return this.request<SidecarChatResult>('POST', '/agent/chat', input);
  }

  async writeProfileFiles(files: SidecarProfileFile[]) {
    return this.request<{ ok: boolean; workspace?: string; written?: string[] }>(
      'POST',
      '/agent/profile-files',
      { files },
    );
  }

  async readProfileFiles(names: string[]) {
    return this.request<{ ok: boolean; workspace?: string; files: SidecarProfileFile[] }>(
      'POST',
      '/agent/profile-files/read',
      { names },
    );
  }

  async readWorkspaceFile(path: string) {
    return this.request<{ ok: boolean; workspace?: string; file: SidecarWorkspaceFile }>(
      'POST',
      '/agent/workspace-files/read',
      { path },
    );
  }

  async listWorkspaceFiles(input: { root?: string; maxDepth?: number; limit?: number } = {}) {
    return this.request<{ ok: boolean; workspace?: string; files: SidecarWorkspaceFileEntry[] }>(
      'POST',
      '/agent/workspace-files/list',
      input,
    );
  }

  async configure(input: SidecarConfigureInput) {
    return this.request<{ ok: boolean; workspace?: string; written?: string[] }>(
      'POST',
      '/agent/configure',
      input,
    );
  }

  async initialize(input: SidecarConfigureInput & { runOpenClaw?: boolean }) {
    return this.request<SidecarInitializeResult>(
      'POST',
      '/agent/initialize',
      input,
    );
  }

  async listSkills() {
    return this.request<{ ok: boolean; skills: SidecarSkill[] }>('GET', '/agent/skills');
  }

  async listExtensions() {
    return this.request<{ ok: boolean; extensions: SidecarExtension[] }>('GET', '/agent/extensions');
  }

  async listBundles() {
    return this.request<{ ok: boolean; bundles: SidecarBundle[] }>('GET', '/agent/bundles');
  }

  async installBundle(input: SidecarBundle) {
    return this.request<{
      ok: boolean;
      installed: SidecarBundle;
      bundles: SidecarBundle[];
      installedSkill?: SidecarSkill;
      installedTemplateSkill?: SidecarSkill;
      installedSkills?: SidecarSkill[];
      registeredExtensions?: SidecarExtension[];
      skills?: SidecarSkill[];
      extensions?: SidecarExtension[];
      skipped?: SidecarBundleDependencyResult[];
      missing?: SidecarBundleDependencyResult[];
      failed?: SidecarBundleDependencyResult[];
    }>(
      'POST',
      '/agent/bundles/install',
      input,
    );
  }

  async uninstallBundle(slug: string) {
    return this.request<{
      ok: boolean;
      removed: SidecarBundle;
      removedSkill?: SidecarSkill;
      bundles: SidecarBundle[];
    }>(
      'DELETE',
      `/agent/bundles/${encodeURIComponent(slug)}`,
    );
  }

  async listSessions() {
    return this.request<{ ok: boolean; sessions: SidecarSession[] }>('GET', '/agent/sessions');
  }

  async listSessionMessages(sessionKey: string) {
    return this.request<{ ok: boolean; sessionKey: string; messages: SessionMessage[] }>(
      'GET',
      `/agent/sessions/${encodeURIComponent(sessionKey)}/messages`,
    );
  }

  async installSkill(input: SidecarInstallSkillInput) {
    return this.request<{ ok: boolean; installed: SidecarSkill; skills: SidecarSkill[] }>(
      'POST',
      '/agent/skills/install',
      input,
    );
  }

  async registerExtension(input: SidecarExtension) {
    return this.request<{ ok: boolean; registered: SidecarExtension; extensions: SidecarExtension[] }>(
      'POST',
      '/agent/extensions/register',
      input,
    );
  }

  async unregisterExtension(kind: SidecarExtension['kind'], slug: string) {
    return this.request<{ ok: boolean; removed: SidecarExtension; extensions: SidecarExtension[] }>(
      'DELETE',
      `/agent/extensions/${encodeURIComponent(kind)}/${encodeURIComponent(slug)}`,
    );
  }

  async updateSkill(slug: string, input: { enabled?: boolean }) {
    return this.request<{ ok: boolean; skill: SidecarSkill }>(
      'PATCH',
      `/agent/skills/${encodeURIComponent(slug)}`,
      input,
    );
  }

  async uninstallSkill(slug: string) {
    return this.request<{ ok: boolean; removed: SidecarSkill; skills: SidecarSkill[] }>(
      'DELETE',
      `/agent/skills/${encodeURIComponent(slug)}`,
    );
  }

  async configureModel(input: SidecarModelConfigInput) {
    return this.request<{
      ok: boolean;
      modelProvider: string;
      model: string;
      baseUrl: string;
      apiKeyConfigured: boolean;
    }>('POST', '/agent/model', input);
  }

  private async chatStream(input: SidecarChatInput, onEvent: (event: SidecarChatStreamEvent) => void) {
    const streamTimeoutMs = Math.max(this.timeoutMs, 5 * 60_000);
    const response = await fetch(new URL('/agent/chat/stream', this.normalizedBaseUrl()), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(streamTimeoutMs),
    });

    if (!response.ok) {
      const text = await response.text();
      const payload = text ? JSON.parse(text) as { error?: string } : {};
      throw new Error(payload.error || `Sidecar stream request failed: ${response.status}`);
    }
    if (!response.body) {
      throw new Error('Sidecar stream response has no body');
    }

    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    let buffer = '';
    let finalEvent: SidecarChatStreamEvent | undefined;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const event = parseStreamLine(line);
          if (!event) continue;
          onEvent(event);
          if (event.type === 'final' || event.type === 'error') {
            finalEvent = event;
          }
        }
      }

      buffer += decoder.decode();
      const event = parseStreamLine(buffer);
      if (event) {
        onEvent(event);
        if (event.type === 'final' || event.type === 'error') {
          finalEvent = event;
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (finalEvent?.type === 'error') {
      const partialContent = finalEvent.content || finalEvent.output || finalEvent.message;
      if (partialContent?.trim()) {
        return {
          ...finalEvent,
          type: 'final' as const,
          ok: true,
          content: `${partialContent.trim()}\n\n（本轮响应被模型或运行时中断，已保留上方已生成内容。你可以继续追问或让 Agent 继续完成。）`,
          output: partialContent,
        };
      }
      throw new Error(humanizeSidecarError(finalEvent.error || finalEvent.stderr || 'Agent sidecar returned an error'));
    }
    if (finalEvent?.type !== 'final') {
      throw new Error('Agent 响应流异常结束，没有收到最终结果。请重试，或把任务拆成更短的问题。');
    }
    return finalEvent;
  }

  private async request<T>(method: 'DELETE' | 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, timeoutMs = this.timeoutMs): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(new URL(path, this.normalizedBaseUrl()), {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await response.text();
      const payload = text ? JSON.parse(text) as T : {} as T;
      if (!response.ok) {
        const message = typeof payload === 'object' && payload && 'error' in payload
          ? String((payload as { error?: unknown }).error)
          : `Sidecar request failed: ${response.status}`;
        throw new Error(message);
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  private normalizedBaseUrl() {
    return this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`;
  }
}

function humanizeSidecarError(message: string) {
  if (/timeout|aborted|abort/i.test(message)) {
    return 'Agent 响应超时或被模型服务中断。请重试，或把任务拆成更短的问题。';
  }
  return message;
}

function parseStreamLine(line: string): SidecarChatStreamEvent | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  return JSON.parse(trimmed) as SidecarChatStreamEvent;
}

function normalizeSidecarEvent(event: SidecarChatStreamEvent): RuntimeEvent {
  if (event.type === 'status') {
    return {
      type: 'status',
      status: event.status,
      text: event.text || 'Agent runtime is running',
      runtimeType: event.runtimeType,
      raw: event,
    };
  }
  if (event.type === 'delta') {
    return {
      type: 'text.delta',
      content: event.content || event.text || '',
      raw: event,
    };
  }
  if (event.type === 'final') {
    return normalizeSidecarFinal(event);
  }
  if (event.type === 'tool') {
    return {
      type: 'tool',
      id: event.id,
      name: event.name || 'runtime-tool',
      status: event.status || 'running',
      arguments: event.arguments,
      result: event.result,
      isError: event.isError,
      raw: event.raw ?? event,
    };
  }
  if (event.type === 'file.created') {
    if (!event.path) {
      return { type: 'raw', raw: event };
    }
    return {
      type: 'file.created',
      path: event.path,
      name: event.name,
      mimeType: event.mimeType,
      sizeBytes: event.sizeBytes,
      raw: event.raw ?? event,
    };
  }
  if (event.type === 'error') {
    return {
      type: 'error',
      message: event.error || event.stderr || 'Agent sidecar returned an error',
      content: event.content || event.output || event.message,
      runtimeType: event.runtimeType,
      exitCode: event.exitCode,
      raw: event,
    };
  }
  return {
    type: 'raw',
    raw: event.raw ?? event,
  };
}

function normalizeSidecarFinal(event: Extract<SidecarChatStreamEvent, { type: 'final' }>): RuntimeFinalEvent {
  return {
    type: 'final',
    ok: event.ok,
    content: event.content || event.output || event.message || '',
    runtimeType: event.runtimeType,
    exitCode: event.exitCode,
    planSteps: event.planSteps,
    toolCalls: event.toolCalls,
    raw: event,
  };
}
