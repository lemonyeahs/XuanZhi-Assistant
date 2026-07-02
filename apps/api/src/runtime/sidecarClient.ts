import type { Agent, MessagePlanStep, MessageToolCall } from '@xuanzhi/shared/protocol';

export type SidecarHealth = {
  ok: boolean;
  runtimeType?: string;
  sidecarProtocolVersion?: number;
  workspace?: string;
  gatewayUrl?: string;
};

export type SidecarStatus = {
  ok: boolean;
  runtimeType?: string;
  modelProvider?: string;
  model?: string | null;
  manifest?: unknown;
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

export class SidecarClient {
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

  async health(timeoutMs?: number) {
    return this.request<SidecarHealth>('GET', '/health', undefined, timeoutMs);
  }

  async status(timeoutMs?: number) {
    return this.request<SidecarStatus>('GET', '/agent/status', undefined, timeoutMs);
  }

  async chat(input: {
    message: string;
    taskId: string;
    sessionKey?: string;
    agentId: string;
    userId: string;
    model?: string;
  }) {
    return this.request<SidecarChatResult>('POST', '/agent/chat', input);
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs = this.timeoutMs): Promise<T> {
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
