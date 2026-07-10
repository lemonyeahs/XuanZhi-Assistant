import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import type { FastifyInstance } from 'fastify';
import type {
  AgentEvent,
  FileAsset,
  LoginResponse,
  Message,
  Task,
  TaskIntent,
  XuanzhiAgentProfile,
} from '@xuanzhi/shared/protocol';
import type { AgentContainerRef, AgentContainerSpec, ContainerStatus, HostRuntime } from '../src/runtime/hostRuntime.js';

const gateway = vi.hoisted(() => {
  type Handler = (payload: unknown) => void;

  const handlers = new Map<string, Set<Handler>>();
  const calls: Array<{ method: string; params?: unknown }> = [];
  const agents: Array<{ id: string; name: string; workspace: string }> = [];
  const sessions: Array<{ key: string; title: string; agentId: string; createdAt: string; updatedAt: string; parentSessionKey?: string }> = [];
  const agentFiles = new Map<string, string>();
  let agentSequence = 0;
  let shouldFailProfileWrites = false;

  const emit = (event: string, payload: unknown) => {
    for (const handler of handlers.get(event) ?? []) {
      handler(payload);
    }
  };

  const client = {
    isConnected: vi.fn(() => true),
    connect: vi.fn(async () => undefined),
    request: vi.fn(async (method: string, params?: unknown) => {
      calls.push({ method, params });

      if (method === 'health') {
        return { ok: true, status: 'ok', agents: [] };
      }

      if (method === 'agents.list') {
        return { agents };
      }

      if (method === 'agents.create') {
        agentSequence += 1;
        const input = params as { workspace?: string };
        const agent = {
          id: `gateway-agent-${agentSequence}`,
          name: `gateway-agent-${agentSequence}`,
          workspace: input.workspace ?? `workspace-${agentSequence}`,
        };
        agents.push(agent);
        return {
          ok: true,
          agentId: agent.id,
          name: agent.name,
          workspace: agent.workspace,
        };
      }

      if (method === 'agents.files.set') {
        if (shouldFailProfileWrites) {
          throw new Error('profile write failed');
        }
        const input = params as { agentId: string; name: string; content: string };
        agentFiles.set(`${input.agentId}:${input.name}`, input.content);
        return { ok: true };
      }

      if (method === 'agents.files.get') {
        const input = params as { agentId: string; name: string };
        const content = agentFiles.get(`${input.agentId}:${input.name}`);
        return content ? { file: { name: input.name, content } } : { file: null };
      }

      if (method === 'agent.identity.get') {
        const input = params as { agentId: string };
        return { agentId: input.agentId, source: 'test-gateway' };
      }

      if (method === 'agents.update') {
        return { ok: true };
      }

      if (method === 'sessions.create') {
        const input = params as { key: string; agentId: string; label?: string; parentSessionKey?: string };
        const key = input.key === 'main'
          ? `agent:${input.agentId}:main`
          : `agent:${input.agentId}:${input.key}`;
        if (
          !sessions.some((session) => session.key === key)
          && input.label
          && sessions.some((session) => session.agentId === input.agentId && session.title === input.label)
        ) {
          throw new Error(`label already in use: ${input.label}`);
        }
        if (!sessions.some((session) => session.key === key)) {
          sessions.push({
            key,
            title: input.label ?? key,
            agentId: input.agentId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            parentSessionKey: input.parentSessionKey,
          });
        }
        return { key };
      }

      if (method === 'sessions.list') {
        return { sessions };
      }

      if (method === 'chat.send') {
        const input = params as { sessionKey: string; message: string };
        if (!sessions.some((session) => session.key === input.sessionKey)) {
          throw new Error(`unknown session: ${input.sessionKey}`);
        }
        const responseDelayMs = input.message.includes('Slow workspace run') ? 80 : 0;
        setTimeout(async () => {
          const [{ mkdirSync, writeFileSync }, { join }] = await Promise.all([
            import('node:fs'),
            import('node:path'),
          ]);
          const gatewayAgentId = input.sessionKey.split(':')[1];
          const workspace = agents.find((agent) => agent.id === gatewayAgentId)?.workspace;
          if (workspace && input.message.includes('Create filtered workspace files')) {
            mkdirSync(join(workspace, 'outputs'), { recursive: true });
            writeFileSync(join(workspace, 'outputs', 'report.pdf'), '%PDF-1.7 filtered report', 'utf8');
            writeFileSync(join(workspace, 'outputs', 'private.pem'), 'PRIVATE KEY', 'utf8');
            writeFileSync(join(workspace, 'SOUL.md'), '# system profile', 'utf8');
          }
          if (workspace && input.message.includes('Create duplicate reports')) {
            mkdirSync(join(workspace, 'first'), { recursive: true });
            mkdirSync(join(workspace, 'second'), { recursive: true });
            writeFileSync(join(workspace, 'first', 'report.txt'), 'first report', 'utf8');
            writeFileSync(join(workspace, 'second', 'report.txt'), 'second report', 'utf8');
          }
          if (workspace && input.message.includes('Create report v1')) {
            mkdirSync(join(workspace, 'outputs'), { recursive: true });
            writeFileSync(join(workspace, 'outputs', 'report.txt'), 'version one', 'utf8');
          }
          if (workspace && input.message.includes('Create report v2')) {
            mkdirSync(join(workspace, 'outputs'), { recursive: true });
            writeFileSync(join(workspace, 'outputs', 'report.txt'), 'version two', 'utf8');
          }
          if (workspace && input.message.includes('Slow workspace run')) {
            mkdirSync(join(workspace, 'outputs'), { recursive: true });
            writeFileSync(join(workspace, 'outputs', 'slow.txt'), 'slow result', 'utf8');
          }
          if (workspace && input.message.includes('Fast workspace run')) {
            mkdirSync(join(workspace, 'outputs'), { recursive: true });
            writeFileSync(join(workspace, 'outputs', 'fast.txt'), 'fast result', 'utf8');
          }
          if (input.message.includes('Disk failed tool')) {
            void (async () => {
              const [{ existsSync, mkdirSync, readFileSync, writeFileSync }, { join }] = await Promise.all([
                import('node:fs'),
                import('node:path'),
              ]);
              const gatewayAgentId = input.sessionKey.split(':')[1] ?? 'gateway-agent-1';
              const sessionsDir = join(process.env.OPENCLAW_WORKSPACE_ROOT!, 'agents', gatewayAgentId, 'sessions');
              const sessionId = 'disk-backfill-runtime-session';
              const indexPath = join(sessionsDir, 'sessions.json');
              mkdirSync(sessionsDir, { recursive: true });
              const currentIndex = existsSync(indexPath)
                ? JSON.parse(readFileSync(indexPath, 'utf8')) as Record<string, unknown>
                : {};
              writeFileSync(
                indexPath,
                JSON.stringify({
                  ...currentIndex,
                  [input.sessionKey]: {
                    key: input.sessionKey,
                    sessionId,
                    title: 'Disk failed tool',
                    status: 'completed',
                    updatedAt: Date.now(),
                    sessionStartedAt: Date.now(),
                  },
                }),
                'utf8',
              );
              writeFileSync(
                join(sessionsDir, `${sessionId}.jsonl`),
                [
                  JSON.stringify({
                    type: 'message',
                    id: 'disk-runtime-user',
                    timestamp: new Date().toISOString(),
                    message: { role: 'user', content: [{ type: 'text', text: input.message }] },
                  }),
                  JSON.stringify({
                    type: 'message',
                    id: 'disk-runtime-assistant',
                    parentId: 'disk-runtime-user',
                    timestamp: new Date(Date.now() + 1).toISOString(),
                    message: {
                      role: 'assistant',
                      content: [
                        { type: 'text', text: 'Runtime disk answer.' },
                        { type: 'toolCall', id: 'tool-disk-fail', name: 'web_fetch', arguments: { url: 'https://example.com' } },
                      ],
                    },
                  }),
                  JSON.stringify({
                    type: 'message',
                    id: 'disk-runtime-result',
                    parentId: 'disk-runtime-assistant',
                    timestamp: new Date(Date.now() + 2).toISOString(),
                    message: {
                      role: 'toolResult',
                      toolCallId: 'tool-disk-fail',
                      toolName: 'web_fetch',
                      content: [{ type: 'text', text: '{"status":"error","error":"blocked"}' }],
                      isError: true,
                    },
                  }),
                ].join('\n'),
                'utf8',
              );
            })();
          }
          if (input.message.includes('Mirror tool')) {
            emit('agent', {
              sessionKey: input.sessionKey,
              stream: 'tool_call',
              data: {
                toolCallId: `tool-${Date.now()}`,
                toolName: 'read',
                path: 'IDENTITY.md',
              },
            });
          }
          if (input.message.includes('Mirror assistant stream')) {
            emit('agent', {
              sessionKey: input.sessionKey,
              stream: 'assistant',
              data: { text: `OpenClaw response: ${input.message}` },
            });
            emit('agent', {
              sessionKey: input.sessionKey,
              stream: 'assistant',
              data: { text: `OpenClaw response: ${input.message}` },
            });
          }
          if (input.message.includes('Realtime failed tool')) {
            emit('agent', {
              sessionKey: input.sessionKey,
              stream: 'tool_call',
              data: {
                toolCallId: 'tool-realtime-fail',
                toolName: 'web_search',
                query: 'latest docs',
              },
            });
            setTimeout(() => {
              emit('agent', {
                sessionKey: input.sessionKey,
                stream: 'tool_result',
                data: {
                  toolCallId: 'tool-realtime-fail',
                  toolName: 'web_search',
                  result: '{"status":"error","error":"missing_api_key"}',
                },
              });
            }, 10);
          }
          const payload: {
            runId: string;
            sessionKey?: string;
            seq: number;
            state: 'final';
            message: { role: string; content: Array<{ type: string; text: string }> };
          } = {
            runId: `run-${Date.now()}`,
            seq: 1,
            state: 'final',
            message: {
              role: 'assistant',
              content: [
                {
                  type: 'text',
                  text: `OpenClaw response: ${input.message}`,
                },
              ],
            },
          };
          if (!input.message.includes('无 sessionKey 事件')) {
            payload.sessionKey = input.sessionKey;
          }
          emit('chat', payload);
        }, 0);
        return { ok: true };
      }

      return { ok: true };
    }),
    on: vi.fn((event: string, handler: Handler) => {
      if (!handlers.has(event)) {
        handlers.set(event, new Set());
      }
      handlers.get(event)!.add(handler);
      return () => {
        handlers.get(event)?.delete(handler);
      };
    }),
    getConnectionStatus: vi.fn(() => ({
      status: 'connected',
      health: 'healthy',
      connectedAt: Date.now(),
      lastHealthCheck: Date.now(),
      lastHealthOk: true,
      consecutiveHealthFailures: 0,
      gatewayVersion: 'test',
      gatewayHost: '127.0.0.1',
      agents: agentSequence,
      deviceId: 'test-device',
      hasDeviceToken: true,
      lastError: null,
    })),
  };

  return {
    calls,
    client,
    reset() {
      calls.length = 0;
      agents.length = 0;
      sessions.length = 0;
      agentFiles.clear();
      handlers.clear();
      agentSequence = 0;
      shouldFailProfileWrites = false;
      client.isConnected.mockClear();
      client.connect.mockClear();
      client.request.mockClear();
      client.on.mockClear();
      client.getConnectionStatus.mockClear();
    },
    failProfileWrites() {
      shouldFailProfileWrites = true;
    },
  };
});

vi.mock('../src/agents/openclawClient.js', () => ({
  getOpenClawClient: () => gateway.client,
}));

const { buildApp } = await import('../src/app.js');
const { createXuanzhiWorkspacePath } = await import('../src/agents/workspace.js');

function testAppConfig(overrides: Partial<Parameters<typeof buildApp>[0]> = {}) {
  return {
    serviceToken: 'dev-token',
    cors: { origin: '*' },
    device: {
      name: 'test',
      id: 'test',
      version: '0.1.0',
      publicBaseUrl: '',
      deploymentMode: 'test',
    },
    modelProvider: {
      type: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:8000/v1',
      model: 'test-model',
    },
    features: {
      pwa: false,
      desktopShell: false,
      runtimeContainers: true,
    },
    runtime: {
      defaultType: 'sidecar' as const,
      sidecarUrl: 'http://sidecar.local',
      sidecarRequestTimeoutMs: 5_000,
      provisionOnRegister: false,
      startProvisionedContainers: true,
    },
    openclaw: {
      wsUrl: 'ws://127.0.0.1:18789',
      requestTimeoutMs: 5_000,
      autoStart: false,
      autoRegisterPlugin: false,
      deviceIdentityPath: '.openclaw-device.json',
      clientId: 'gateway-client',
      clientMode: 'backend',
      scopes: ['operator.read', 'operator.write'],
    },
    ...overrides,
  } satisfies Parameters<typeof buildApp>[0];
}

function legacyOpenClawTestConfig() {
  return testAppConfig({
    features: {
      pwa: false,
      desktopShell: false,
      runtimeContainers: false,
    },
    runtime: {
      defaultType: 'legacy-openclaw',
      sidecarUrl: undefined,
      sidecarRequestTimeoutMs: 5_000,
      provisionOnRegister: false,
      startProvisionedContainers: true,
    },
  });
}

class FakeHostRuntime implements HostRuntime {
  readonly hostId = 'fake-host';
  readonly networks: string[] = [];
  readonly created: AgentContainerSpec[] = [];
  readonly started: string[] = [];
  readonly stopped: string[] = [];
  readonly knownContainers = new Set<string>();
  failCreate = false;

  async ensureNetwork(networkName: string) {
    this.networks.push(networkName);
  }

  async createAgentContainer(input: AgentContainerSpec): Promise<AgentContainerRef> {
    if (this.failCreate) {
      throw new Error('docker create failed');
    }
    this.created.push(input);
    const suffix = input.agent.id.replace(/[^a-zA-Z0-9_.-]+/g, '-').slice(0, 48);
    const containerName = `xuanzhi-agent-${suffix}`;
    this.knownContainers.add(containerName);
    return {
      hostId: this.hostId,
      containerId: `container-${input.agent.id}`,
      containerName,
      volumeName: `xuanzhi-agent-workspace-${suffix}`,
      sidecarInternalUrl: `http://${containerName}:${input.template.sidecarPort}`,
    };
  }

  async startAgentContainer(containerName: string) {
    this.knownContainers.add(containerName);
    this.started.push(containerName);
  }

  async stopAgentContainer(containerName: string) {
    this.stopped.push(containerName);
  }

  async inspectAgentContainer(containerName: string): Promise<ContainerStatus> {
    if (!this.knownContainers.has(containerName)) {
      return {
        exists: false,
        running: false,
        containerName,
      };
    }
    return {
      exists: true,
      running: this.started.includes(containerName),
      containerId: `container-${containerName}`,
      containerName,
      health: this.started.includes(containerName) ? 'healthy' : 'created',
    };
  }
}

async function login(app: FastifyInstance, username: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: {
      username,
      password: 'dev-password',
    },
  });

  expect(response.statusCode).toBe(200);
  return response.json<LoginResponse>();
}

async function createTask(
  app: FastifyInstance,
  token: string,
  userInput: string,
  options: { intent?: TaskIntent; title?: string } = {},
) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/tasks',
    headers: {
      authorization: `Bearer ${token}`,
    },
    payload: {
      title: options.title ?? userInput.trim().slice(0, 28),
      userInput,
      intent: options.intent ?? 'general',
      userId: 'spoofed-user',
    },
  });

  expect(response.statusCode).toBe(201);
  return response.json<Task>();
}

async function sendUserMessage(
  app: FastifyInstance,
  token: string,
  taskId: string,
  content: string,
  contextFileIds?: string[],
) {
  const response = await app.inject({
    method: 'POST',
    url: `/api/tasks/${taskId}/messages`,
    headers: {
      authorization: `Bearer ${token}`,
    },
    payload: {
      role: 'user',
      content,
      contextFileIds,
    },
  });

  expect(response.statusCode).toBe(201);
  return response.json<Message>();
}

function mockSidecarProfileStore() {
  const files = new Map<string, string>();
  const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = String(input);
    const path = new URL(url).pathname;
    if (url.endsWith('/health')) {
      return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
    }
    if (url.endsWith('/agent/status')) {
      return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
    }
    if (url.endsWith('/agent/initialize') || url.endsWith('/agent/configure') || url.endsWith('/agent/profile-files')) {
      const body = init?.body ? JSON.parse(String(init.body)) as { files?: Array<{ name: string; content: string }> } : {};
      requests.push({ path, body: body as unknown as Record<string, unknown> });
      for (const file of body.files ?? []) {
        files.set(file.name, file.content);
      }
      if (url.endsWith('/agent/initialize')) {
        files.set('.xuanzhi/init-state.json', JSON.stringify({
          initialized: true,
          agentId: (body as { agentId?: string }).agentId,
          profileHash: 'test-profile-hash',
          writtenFiles: [...files.keys()],
          sessionKey: `agent:${(body as { agentId?: string }).agentId}:bootstrap`,
          initializedAt: '2026-07-02T00:00:00.000Z',
        }));
        return new Response(JSON.stringify({
          ok: true,
          initialized: true,
          workspace: '/workspace',
          profileHash: 'test-profile-hash',
          writtenFiles: [...files.keys()],
          sessionKey: `agent:${(body as { agentId?: string }).agentId}:bootstrap`,
          initializedAt: '2026-07-02T00:00:00.000Z',
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, workspace: '/workspace', written: [...files.keys()] }), { status: 200 });
    }
    if (url.endsWith('/agent/profile-files/read')) {
      const body = init?.body ? JSON.parse(String(init.body)) as { names?: string[] } : {};
      return new Response(JSON.stringify({
        ok: true,
        workspace: '/workspace',
        files: (body.names ?? []).map((name) => ({
          name,
          content: files.get(name) ?? '',
          available: files.has(name),
        })),
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;
  return { files, requests };
}

const testProfile: XuanzhiAgentProfile = {
  version: 1,
  agentName: '张三的玄知助理',
  identity: {
    displayName: '张三',
    role: '密评工程师',
    organization: '玄知实验室',
    researchFields: ['密评合规', 'SM 系列算法'],
    experience: 'expert',
  },
  requirements: {
    tone: '工程务实',
    depth: '深度研究',
    language: 'zh-CN',
    autoMode: true,
    expertDomains: ['密码协议'],
    notificationPrefs: { wechat: true, email: false },
  },
  access: {
    role: 'user',
    isolatedWorkspace: true,
  },
};

async function waitForCondition(assertion: () => void | Promise<void>) {
  let lastError: unknown;
  for (let index = 0; index < 100; index += 1) {
    try {
      await assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw lastError;
}

describe('xuanzhi api with OpenClaw Gateway', () => {
  let app: FastifyInstance;
  let workspaceRoot: string;
  let previousWorkspaceRoot: string | undefined;
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    previousWorkspaceRoot = process.env.OPENCLAW_WORKSPACE_ROOT;
    workspaceRoot = mkdtempSync(join(tmpdir(), 'xuanzhi-workspace-'));
    process.env.OPENCLAW_WORKSPACE_ROOT = workspaceRoot;
    gateway.reset();
    app = buildApp(legacyOpenClawTestConfig());
    await app.ready();
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    await app.close();
    if (previousWorkspaceRoot === undefined) {
      delete process.env.OPENCLAW_WORKSPACE_ROOT;
    } else {
      process.env.OPENCLAW_WORKSPACE_ROOT = previousWorkspaceRoot;
    }
    rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it('marks sidecar runtime messages and plan steps completed after final stream events', async () => {
    let chatRequestBody: { agentId?: string; sessionKey?: string } | undefined;
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/agent/status')) {
        return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
      }
      if (url.endsWith('/agent/chat/stream')) {
        chatRequestBody = JSON.parse(String(init?.body ?? '{}')) as {
          agentId?: string;
          sessionKey?: string;
        };
        const stream = new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode('{"type":"status","status":"running","text":"OpenClaw Gateway event stream connected"}\n'));
            controller.enqueue(encoder.encode('{"type":"delta","content":"hello"}\n'));
            controller.enqueue(encoder.encode('{"type":"final","ok":true,"runtimeType":"openclaw","content":"hello","exitCode":0}\n'));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const sidecarApp = buildApp({
      serviceToken: 'dev-token',
      cors: { origin: '*' },
      device: {
        name: 'test',
        id: 'test',
        version: '0.1.0',
        publicBaseUrl: '',
        deploymentMode: 'test',
      },
      modelProvider: {
        type: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:8000/v1',
        model: 'test-model',
      },
      features: {
        pwa: false,
        desktopShell: false,
        runtimeContainers: true,
      },
      runtime: {
        defaultType: 'legacy-openclaw',
        sidecarUrl: 'http://sidecar.local',
        sidecarRequestTimeoutMs: 5_000,
      },
      openclaw: {
        wsUrl: 'ws://127.0.0.1:18789',
        requestTimeoutMs: 5_000,
        autoStart: false,
        autoRegisterPlugin: false,
        deviceIdentityPath: '.openclaw-device.json',
        clientId: 'gateway-client',
        clientMode: 'backend',
        scopes: ['operator.read', 'operator.write'],
      },
    });
    await sidecarApp.ready();

    try {
      const userA = await login(sidecarApp, 'alice');
      const mainResponse = await sidecarApp.inject({
        method: 'POST',
        url: `/api/agents/${userA.agent?.id}/main-task`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(mainResponse.statusCode).toBe(200);
      const task = mainResponse.json<Task>();

      await sendUserMessage(sidecarApp, userA.token, task.id, task.userInput);

      await waitForCondition(async () => {
        const taskResponse = await sidecarApp.inject({
          method: 'GET',
          url: `/api/tasks/${task.id}`,
          headers: { authorization: `Bearer ${userA.token}` },
        });
        expect(taskResponse.json<Task>().status).toBe('completed');
      });

      const messagesResponse = await sidecarApp.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      const assistantMessage = messagesResponse.json<Message[]>().find((message) => message.role === 'assistant');

      expect(assistantMessage).toMatchObject({
        content: 'hello',
        status: 'completed',
      });
      expect(assistantMessage?.planSteps?.every((step) => step.status !== 'running' && step.status !== 'pending')).toBe(true);
      expect(chatRequestBody).toMatchObject({
        agentId: userA.agent?.id,
        sessionKey: `agent:${userA.agent?.id}:main`,
      });
    } finally {
      await sidecarApp.close();
    }
  });

  it('merges overlapping cumulative sidecar deltas without duplicating text', async () => {
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/agent/status')) {
        return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
      }
      if (url.endsWith('/agent/chat/stream')) {
        JSON.parse(String(init?.body ?? '{}'));
        const stream = new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode('{"type":"status","status":"running","text":"OpenClaw Gateway event stream connected"}\n'));
            controller.enqueue(encoder.encode('{"type":"delta","content":"alpha beta"}\n'));
            controller.enqueue(encoder.encode('{"type":"delta","content":"beta gamma"}\n'));
            controller.enqueue(encoder.encode('{"type":"delta","content":"gamma delta"}\n'));
            controller.enqueue(encoder.encode('{"type":"final","ok":true,"runtimeType":"openclaw","content":"","exitCode":0}\n'));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const sidecarApp = buildApp(testAppConfig({
      runtime: {
        defaultType: 'legacy-openclaw',
        sidecarUrl: 'http://sidecar.local',
        sidecarRequestTimeoutMs: 5_000,
      },
    }));
    await sidecarApp.ready();

    try {
      const userA = await login(sidecarApp, 'alice');
      const mainResponse = await sidecarApp.inject({
        method: 'POST',
        url: `/api/agents/${userA.agent?.id}/main-task`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      const task = mainResponse.json<Task>();

      await sendUserMessage(sidecarApp, userA.token, task.id, task.userInput);

      await waitForCondition(async () => {
        const taskResponse = await sidecarApp.inject({
          method: 'GET',
          url: `/api/tasks/${task.id}`,
          headers: { authorization: `Bearer ${userA.token}` },
        });
        expect(taskResponse.json<Task>().status).toBe('completed');
      });

      const messagesResponse = await sidecarApp.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      const assistantMessage = messagesResponse.json<Message[]>().find((message) => message.role === 'assistant');

      expect(assistantMessage?.content).toBe('alpha beta gamma delta');
    } finally {
      await sidecarApp.close();
    }
  });

  it('routes an agent with a bound dedicated container to its own sidecar instead of the shared sidecar', async () => {
    const requests: Array<{ url: string; body?: { agentId?: string; sessionKey?: string } }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      requests.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) as { agentId?: string; sessionKey?: string } : undefined,
      });
      if (url.endsWith('/agent/status')) {
        return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
      }
      if (url.endsWith('/agent/chat/stream')) {
        const stream = new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode('{"type":"final","ok":true,"runtimeType":"openclaw","content":"dedicated ok","exitCode":0}\n'));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const fakeHostRuntime = new FakeHostRuntime();
    const sidecarApp = buildApp(testAppConfig({
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://shared-sidecar.local',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: true,
        startProvisionedContainers: true,
      },
    }), {
      hostRuntime: fakeHostRuntime,
    });
    await sidecarApp.ready();

    try {
      const registered = await sidecarApp.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          username: 'dedicated-route-user',
          name: 'Dedicated Route User',
          password: 'dev-password',
        },
      });
      const user = registered.json<LoginResponse>();
      const mainResponse = await sidecarApp.inject({
        method: 'POST',
        url: `/api/agents/${user.agent?.id}/main-task`,
        headers: { authorization: `Bearer ${user.token}` },
      });
      const task = mainResponse.json<Task>();
      await sendUserMessage(sidecarApp, user.token, task.id, 'use my own container');

      await waitForCondition(async () => {
        const response = await sidecarApp.inject({
          method: 'GET',
          url: `/api/tasks/${task.id}`,
          headers: { authorization: `Bearer ${user.token}` },
        });
        expect(response.json<Task>().status).toBe('completed');
      });

      const chatRequest = requests.find((request) => request.url.endsWith('/agent/chat/stream'));
      expect(chatRequest?.url).toBe(`${user.agent?.sidecarUrl}/agent/chat/stream`);
      expect(chatRequest?.url).not.toContain('shared-sidecar.local');
      expect(chatRequest?.body).toMatchObject({
        agentId: user.agent?.id,
        sessionKey: `agent:${user.agent?.id}:main`,
      });
    } finally {
      await sidecarApp.close();
    }
  });

  it('imports only Sidecar workspace files changed during the current run', async () => {
    type WorkspaceFileRecord = {
      content: string;
      mimeType: string;
      mtimeMs: number;
    };

    const workspaceFiles = new Map<string, WorkspaceFileRecord>();
    const oldMtimeMs = Date.now() - 60_000;
    const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const currentFileName = `current-report-${runId}.md`;
    const putWorkspaceFile = (
      logicalPath: string,
      content: string,
      mtimeMs: number,
      mimeType = 'text/markdown',
    ) => {
      workspaceFiles.set(logicalPath, { content, mimeType, mtimeMs });
    };
    const listWorkspaceFiles = () => [...workspaceFiles.entries()].map(([logicalPath, file]) => ({
      path: logicalPath,
      logicalPath,
      name: logicalPath.split('/').at(-1) ?? logicalPath,
      sizeBytes: Buffer.byteLength(file.content),
      mtimeMs: file.mtimeMs,
    }));
    const resolveWorkspaceFile = (path: string) => {
      const logicalPath = `.openclaw/workspace/${path
        .replace(/^\/workspace\//, '')
        .replace(/^\.openclaw\/workspace\//, '')}`;
      return { logicalPath, file: workspaceFiles.get(logicalPath) };
    };

    putWorkspaceFile(`.openclaw/workspace/old-report-${runId}.md`, '# Old report', oldMtimeMs);
    putWorkspaceFile('.openclaw/workspace/BOOTSTRAP.md', '# Boot', oldMtimeMs);

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/health') || url.endsWith('/agent/status')) {
        return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
      }
      if (url.endsWith('/agent/workspace-files/list')) {
        return new Response(JSON.stringify({
          ok: true,
          workspace: '/workspace',
          files: listWorkspaceFiles(),
        }), { status: 200 });
      }
      if (url.endsWith('/agent/workspace-files/read')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { path?: string };
        const { logicalPath, file } = resolveWorkspaceFile(body.path ?? '');
        if (!file) {
          return new Response(JSON.stringify({ ok: false, error: 'not found' }), { status: 404 });
        }
        return new Response(JSON.stringify({
          ok: true,
          workspace: '/workspace',
          file: {
            path: logicalPath,
            logicalPath,
            name: logicalPath.split('/').at(-1),
            content: file.content,
            mimeType: file.mimeType,
            sizeBytes: Buffer.byteLength(file.content),
            mtimeMs: file.mtimeMs,
          },
        }), { status: 200 });
      }
      if (url.endsWith('/agent/chat/stream')) {
        putWorkspaceFile(
          `.openclaw/workspace/${currentFileName}`,
          `# Current report ${runId}`,
          Date.now() + 1_000,
        );
        putWorkspaceFile(
          '.openclaw/workspace/openclaw-workspace-state.json',
          '{"ok":true}',
          Date.now() + 1_000,
          'application/json',
        );
        const stream = new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode(JSON.stringify({
              type: 'final',
              ok: true,
              runtimeType: 'openclaw',
              content: 'created current-report.md',
              exitCode: 0,
            }) + '\n'));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const sidecarApp = buildApp(testAppConfig({
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://sidecar.local',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: true,
      },
    }));
    await sidecarApp.ready();

    try {
      const registered = await sidecarApp.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          username: `scan${runId}`,
          name: 'Sidecar Scan User',
          password: 'dev-password',
        },
      });
      expect(registered.statusCode).toBe(201);
      const userA = registered.json<LoginResponse>();
      const mainResponse = await sidecarApp.inject({
        method: 'POST',
        url: `/api/agents/${userA.agent?.id}/main-task`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(mainResponse.statusCode).toBe(200);
      const task = mainResponse.json<Task>();

      await sendUserMessage(sidecarApp, userA.token, task.id, 'create a current report');

      await waitForCondition(async () => {
        const response = await sidecarApp.inject({
          method: 'GET',
          url: `/api/tasks/${task.id}/file-assets`,
          headers: { authorization: `Bearer ${userA.token}` },
        });
        expect(response.json<FileAsset[]>().map((file) => file.title)).toEqual([currentFileName]);
      });
    } finally {
      await sidecarApp.close();
    }
  });

  it('prepares and starts a dedicated container on first chat when no shared sidecar is configured', async () => {
    let chatUrl = '';
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
      }
      if (url.endsWith('/agent/status')) {
        return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
      }
      if (url.endsWith('/agent/chat/stream')) {
        chatUrl = url;
        const body = JSON.parse(String(init?.body ?? '{}')) as { agentId?: string; sessionKey?: string };
        const stream = new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode(JSON.stringify({
              type: 'final',
              ok: true,
              runtimeType: 'openclaw',
              content: `started ${body.agentId}`,
              exitCode: 0,
            }) + '\n'));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const fakeHostRuntime = new FakeHostRuntime();
    const provisionApp = buildApp(testAppConfig({
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: undefined,
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: true,
      },
    }), {
      hostRuntime: fakeHostRuntime,
    });
    await provisionApp.ready();

    try {
      const registered = await provisionApp.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          username: 'lazy-container-user',
          name: 'Lazy Container User',
          password: 'dev-password',
        },
      });
      const user = registered.json<LoginResponse>();
      expect(user.agent?.containerName).toBeNull();

      const mainResponse = await provisionApp.inject({
        method: 'POST',
        url: `/api/agents/${user.agent?.id}/main-task`,
        headers: { authorization: `Bearer ${user.token}` },
      });
      const task = mainResponse.json<Task>();
      await sendUserMessage(provisionApp, user.token, task.id, 'start on demand');

      await waitForCondition(async () => {
        const response = await provisionApp.inject({
          method: 'GET',
          url: `/api/tasks/${task.id}`,
          headers: { authorization: `Bearer ${user.token}` },
        });
        expect(response.json<Task>().status).toBe('completed');
      });

      expect(fakeHostRuntime.created).toHaveLength(1);
      expect(fakeHostRuntime.started).toHaveLength(1);
      expect(chatUrl).toContain(fakeHostRuntime.started[0]!);
    } finally {
      await provisionApp.close();
    }
  });

  it('authenticates test users and returns the user agent', async () => {
    const { token, user, agent } = await login(app, 'alice');

    expect(agent).toMatchObject({
      userId: user.id,
      workspace: createXuanzhiWorkspacePath(user.username),
    });

    const meResponse = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    expect(meResponse.statusCode).toBe(200);
    expect(meResponse.json<LoginResponse>()).toMatchObject({
      user: {
        id: user.id,
        username: 'alice',
      },
      agent: {
        userId: user.id,
      },
    });
  });

  it('allows a signed-in user to change their own password', async () => {
    const registered = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'password-user',
        name: 'Password User',
        password: 'old-password',
      },
    });
    expect(registered.statusCode).toBe(201);
    const { token } = registered.json<LoginResponse>();

    const change = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        currentPassword: 'old-password',
        nextPassword: 'new-password',
      },
    });
    expect(change.statusCode).toBe(200);

    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        username: 'password-user',
        password: 'old-password',
      },
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        username: 'password-user',
        password: 'new-password',
      },
    });
    expect(newLogin.statusCode).toBe(200);
  });

  it('creates an isolated local agent during registration and defers Gateway creation', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'new-user',
        name: 'New User',
        password: 'dev-password',
      },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json<LoginResponse>();
    expect(body.agent).toMatchObject({
      userId: body.user.id,
      gatewayAgentId: null,
      workspace: createXuanzhiWorkspacePath(body.user.username),
    });
    expect(gateway.calls.some((call) => call.method === 'agents.create')).toBe(false);
    expect(gateway.calls.some((call) => call.method === 'agents.update')).toBe(false);
  });

  it('provisions and starts a dedicated sidecar container during registration when enabled', async () => {
    const fakeHostRuntime = new FakeHostRuntime();
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const provisionApp = buildApp(testAppConfig({
      runtime: {
        defaultType: 'sidecar',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: true,
        startProvisionedContainers: true,
      },
    }), {
      hostRuntime: fakeHostRuntime,
    });
    await provisionApp.ready();

    try {
      const response = await provisionApp.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          username: 'container-user',
          name: 'Container User',
          password: 'dev-password',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json<LoginResponse & { agentProvisioning?: { ok: boolean; status: string } }>();
      expect(body.agentProvisioning).toEqual({ ok: true, status: 'started' });
      expect(body.agent).toMatchObject({
        runtimeType: 'sidecar',
        templateId: 'openclaw-standard',
        hostId: 'fake-host',
        status: 'idle',
      });
      expect(body.agent?.containerName).toMatch(/^xuanzhi-agent-agent_/);
      expect(body.agent?.volumeName).toMatch(/^xuanzhi-agent-workspace-agent_/);
      expect(body.agent?.sidecarUrl).toBe(body.agent?.sidecarInternalUrl);
      expect(fakeHostRuntime.created).toHaveLength(1);
      expect(fakeHostRuntime.created[0]).toMatchObject({
        networkName: 'xuanzhi-agent-net',
        template: expect.objectContaining({ id: 'openclaw-standard' }),
      });
      expect(fakeHostRuntime.started).toEqual([body.agent?.containerName]);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        new URL('/health', `${body.agent?.sidecarUrl}/`),
        expect.objectContaining({ method: 'GET' }),
      );
    } finally {
      await provisionApp.close();
    }
  });

  it('keeps registration successful and marks the agent errored when container provisioning fails', async () => {
    const fakeHostRuntime = new FakeHostRuntime();
    fakeHostRuntime.failCreate = true;

    const provisionApp = buildApp(testAppConfig({
      runtime: {
        defaultType: 'sidecar',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: true,
        startProvisionedContainers: true,
      },
    }), {
      hostRuntime: fakeHostRuntime,
    });
    await provisionApp.ready();

    try {
      const response = await provisionApp.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          username: 'failed-container-user',
          name: 'Failed Container User',
          password: 'dev-password',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json<LoginResponse & {
        agentProvisioning?: { ok: boolean; status: string; error?: string };
      }>();
      expect(body.user.username).toBe('failed-container-user');
      expect(body.agent).toMatchObject({
        runtimeType: 'sidecar',
        templateId: 'openclaw-standard',
        status: 'error',
      });
      expect(body.agentProvisioning).toMatchObject({
        ok: false,
        status: 'failed',
        error: 'docker create failed',
      });
      expect(fakeHostRuntime.created).toHaveLength(0);
      expect(fakeHostRuntime.started).toHaveLength(0);
    } finally {
      await provisionApp.close();
    }
  });

  it('initializes an existing registered agent after template selection', async () => {
    const fakeHostRuntime = new FakeHostRuntime();
    const sidecar = mockSidecarProfileStore();

    const provisionApp = buildApp(testAppConfig({
      runtime: {
        defaultType: 'sidecar',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: true,
      },
    }), {
      hostRuntime: fakeHostRuntime,
    });
    await provisionApp.ready();

    try {
      const registered = await provisionApp.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          username: 'template-picker-user',
          name: 'Template Picker User',
          password: 'dev-password',
        },
      });
      const loginBody = registered.json<LoginResponse>();
      expect(loginBody.agent?.profile).toBeNull();

      const response = await provisionApp.inject({
        method: 'POST',
        url: `/api/agents/${loginBody.agent?.id}/initialize`,
        headers: { authorization: `Bearer ${loginBody.token}` },
        payload: {
          templateId: 'openclaw-standard',
          profile: {
            version: 1,
            agentName: 'Template Picker Agent',
            identity: {
              displayName: 'Template Picker User',
              role: '密码学研究员',
              organization: '玄知实验室',
              researchFields: ['密码协议'],
              experience: 'expert',
            },
            requirements: {
              tone: '工程务实',
              depth: '深度研究',
              language: 'zh-CN',
              autoMode: true,
              expertDomains: ['密码协议'],
            },
            access: {
              role: 'user',
              isolatedWorkspace: true,
            },
          },
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json<{
        agent: LoginResponse['agent'];
        provisioning: { ok: boolean; status: string };
      }>();
      expect(body.provisioning).toEqual({ ok: true, status: 'ready' });
      expect(body.runtimeInitialization).toMatchObject({
        initialized: true,
        profileHash: 'test-profile-hash',
      });
      expect(body.agent).toMatchObject({
        status: 'idle',
        templateId: 'openclaw-standard',
        profile: expect.objectContaining({ agentName: 'Template Picker Agent' }),
      });
      expect(fakeHostRuntime.created).toHaveLength(1);
      expect(fakeHostRuntime.started).toEqual([body.agent?.containerName]);
      expect(sidecar.requests.map((request) => request.path)).toContain('/agent/initialize');
      expect(sidecar.files.get('USER.md')).toContain('Template Picker User');
      expect(sidecar.files.get('USER.md')).toContain('密码学研究员');
      expect(sidecar.files.get('MEMORY.md')).toContain('Template Picker Agent');
      expect(sidecar.files.get('BOOTSTRAP.md')).toContain('Initialization status: complete.');
      expect(sidecar.files.get('.xuanzhi/init-state.json')).toContain('"initialized":true');
    } finally {
      await provisionApp.close();
    }
  });

  it('syncs registration wizard profile into the shared sidecar when containers are disabled', async () => {
    const sidecar = mockSidecarProfileStore();
    const sharedSidecarApp = buildApp(testAppConfig({
      features: {
        pwa: false,
        desktopShell: false,
        runtimeContainers: false,
      },
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://sidecar.local',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: true,
      },
    }));
    await sharedSidecarApp.ready();

    try {
      const registered = await sharedSidecarApp.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          username: 'shared-sidecar-user',
          name: 'Shared Sidecar User',
          password: 'dev-password',
        },
      });
      const loginBody = registered.json<LoginResponse>();

      const response = await sharedSidecarApp.inject({
        method: 'POST',
        url: `/api/agents/${loginBody.agent?.id}/initialize`,
        headers: { authorization: `Bearer ${loginBody.token}` },
        payload: {
          templateId: 'openclaw-standard',
          profile: testProfile,
        },
      });

      expect(response.statusCode).toBe(200);
      const initializeBody = response.json<{
        provisioning: { status: string };
        runtimeInitialization?: { initialized: boolean; profileHash?: string };
      }>();
      expect(initializeBody.provisioning.status).toBe('shared-sidecar');
      expect(initializeBody.runtimeInitialization).toMatchObject({ initialized: true });
      expect(sidecar.requests.map((request) => request.path)).toContain('/agent/initialize');
      expect(sidecar.files.get('USER.md')).toContain(testProfile.identity.displayName);
      expect(sidecar.files.get('AGENTS.md')).toContain(testProfile.requirements.depth);
      expect(sidecar.files.get('MEMORY.md')).toContain(testProfile.agentName);
      expect(sidecar.files.get('BOOTSTRAP.md')).toContain('Initialization status: complete.');

      const profileResponse = await sharedSidecarApp.inject({
        method: 'GET',
        url: `/api/agents/${loginBody.agent?.id}/openclaw-profile`,
        headers: { authorization: `Bearer ${loginBody.token}` },
      });
      const body = profileResponse.json<{
        files: Array<{ name: string; available: boolean; content: string }>;
        bootstrapFiles: string[];
      }>();
      expect(body.bootstrapFiles).toEqual(['USER.md', 'AGENTS.md', 'IDENTITY.md', 'SOUL.md', 'MEMORY.md', 'BOOTSTRAP.md']);
      expect(body.files.every((file) => file.available)).toBe(true);
      expect(body.files.find((file) => file.name === 'USER.md')?.content).toContain(testProfile.identity.displayName);
    } finally {
      await sharedSidecarApp.close();
    }
  });

  it('binds tasks to currentUser and keeps task lists isolated', async () => {
    const userA = await login(app, 'alice');
    const userB = await login(app, 'bob');

    const taskA = await createTask(app, userA.token, 'Summarize document A');
    const taskB = await createTask(app, userB.token, 'Summarize document B');

    expect(taskA.userId).toBe(userA.user.id);
    expect(taskB.userId).toBe(userB.user.id);

    const tasksAResponse = await app.inject({
      method: 'GET',
      url: '/api/tasks',
      headers: {
        authorization: `Bearer ${userA.token}`,
      },
    });
    const tasksBResponse = await app.inject({
      method: 'GET',
      url: '/api/tasks',
      headers: {
        authorization: `Bearer ${userB.token}`,
      },
    });

    expect(tasksAResponse.json<Task[]>()).toHaveLength(1);
    expect(tasksAResponse.json<Task[]>()[0].id).toBe(taskA.id);
    expect(tasksBResponse.json<Task[]>()).toHaveLength(1);
    expect(tasksBResponse.json<Task[]>()[0].id).toBe(taskB.id);

    const forbiddenDetail = await app.inject({
      method: 'GET',
      url: `/api/tasks/${taskB.id}`,
      headers: {
        authorization: `Bearer ${userA.token}`,
      },
    });

    expect(forbiddenDetail.statusCode).toBe(404);
  });

  it('keeps sidecar main tasks isolated for users without gateway agent ids', async () => {
    const sidecarApp = buildApp(testAppConfig({
      features: {
        pwa: false,
        desktopShell: false,
        runtimeContainers: false,
      },
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://sidecar.local',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: true,
      },
    }));
    await sidecarApp.ready();

    try {
      const userA = await login(sidecarApp, 'alice');
      const userB = await login(sidecarApp, 'bob');
      expect(userA.agent?.gatewayAgentId).toBeFalsy();
      expect(userB.agent?.gatewayAgentId).toBeFalsy();

      const mainAResponse = await sidecarApp.inject({
        method: 'POST',
        url: `/api/agents/${userA.agent?.id}/main-task`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      const mainBResponse = await sidecarApp.inject({
        method: 'POST',
        url: `/api/agents/${userB.agent?.id}/main-task`,
        headers: { authorization: `Bearer ${userB.token}` },
      });

      expect(mainAResponse.statusCode).toBe(200);
      expect(mainBResponse.statusCode).toBe(200);
      const mainA = mainAResponse.json<Task>();
      const mainB = mainBResponse.json<Task>();

      expect(mainA.id).not.toBe(mainB.id);
      expect(mainA.userId).toBe(userA.user.id);
      expect(mainB.userId).toBe(userB.user.id);
      expect(mainA.agentId).toBe(userA.agent?.id);
      expect(mainB.agentId).toBe(userB.agent?.id);
      expect(mainA.sessionKey).toBe(`agent:${userA.agent?.id}:main`);
      expect(mainB.sessionKey).toBe(`agent:${userB.agent?.id}:main`);

      const forbiddenDetail = await sidecarApp.inject({
        method: 'GET',
        url: `/api/tasks/${mainA.id}`,
        headers: { authorization: `Bearer ${userB.token}` },
      });
      expect(forbiddenDetail.statusCode).toBe(404);
    } finally {
      await sidecarApp.close();
    }
  });

  it('keeps user agent lists isolated between accounts', async () => {
    const userA = await login(app, 'alice');
    const userB = await login(app, 'bob');

    const [agentsAResponse, agentsBResponse] = await Promise.all([
      app.inject({
        method: 'GET',
        url: '/api/agents',
        headers: { authorization: `Bearer ${userA.token}` },
      }),
      app.inject({
        method: 'GET',
        url: '/api/agents',
        headers: { authorization: `Bearer ${userB.token}` },
      }),
    ]);

    expect(agentsAResponse.statusCode).toBe(200);
    expect(agentsBResponse.statusCode).toBe(200);

    const agentsA = agentsAResponse.json<LoginResponse['agent'][]>();
    const agentsB = agentsBResponse.json<LoginResponse['agent'][]>();

    expect(agentsA).toHaveLength(1);
    expect(agentsB).toHaveLength(1);
    expect(agentsA[0]).toMatchObject({
      userId: userA.user.id,
      workspace: createXuanzhiWorkspacePath(userA.user.username),
    });
    expect(agentsB[0]).toMatchObject({
      userId: userB.user.id,
      workspace: createXuanzhiWorkspacePath(userB.user.username),
    });
    expect(agentsA[0]?.id).not.toBe(agentsB[0]?.id);
  });

  it('dispatches user messages to OpenClaw sessions and stores the assistant reply', async () => {
    const userA = await login(app, 'alice');
    await app.inject({
      method: 'PATCH',
      url: `/api/agents/${userA.agent?.id}/profile`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { profile: testProfile },
    });
    const task = await createTask(app, userA.token, 'Explain the uploaded notes');

    await sendUserMessage(app, userA.token, task.id, task.userInput);

    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>().status).toBe('completed');
    });

    const [messagesResponse, eventsResponse] = await Promise.all([
      app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
      }),
      app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/events`,
        headers: { authorization: `Bearer ${userA.token}` },
      }),
    ]);

    const messages = messagesResponse.json<Message[]>();
    const events = eventsResponse.json<AgentEvent[]>();

    expect(gateway.calls.map((call) => call.method)).toEqual(
      expect.arrayContaining(['agents.create', 'agents.files.set', 'sessions.create', 'chat.send']),
    );
    const fileSetCalls = gateway.calls.filter((call) => call.method === 'agents.files.set');
    expect(fileSetCalls.map((call) => (call.params as { name: string }).name)).toEqual(
      expect.arrayContaining(['USER.md', 'AGENTS.md', 'IDENTITY.md', 'SOUL.md', 'MEMORY.md', 'BOOTSTRAP.md']),
    );
    expect(JSON.stringify(fileSetCalls.map((call) => call.params))).toContain('张三');
    expect(JSON.stringify(fileSetCalls.map((call) => call.params))).toContain('密评工程师');
    const chatSendCall = gateway.calls.find((call) => call.method === 'chat.send');
    expect(chatSendCall?.params).toMatchObject({
      message: 'Explain the uploaded notes',
    });
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages.at(-1)).toMatchObject({
      role: 'assistant',
      status: 'completed',
    });
    expect(messages.at(-1)?.content).toContain('Explain the uploaded notes');
    expect(events.map((event) => event.type)).toContain('agent.answer.created');
  });

  it('does not duplicate visible text from mirrored agent assistant streams', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Mirror assistant stream');

    await sendUserMessage(app, userA.token, task.id, task.userInput);

    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>().status).toBe('completed');
    });

    const messagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const assistant = messagesResponse.json<Message[]>().find((message) => message.role === 'assistant');

    expect(assistant?.content).toBe('OpenClaw response: Mirror assistant stream');
  });

  it('syncs and reads all OpenClaw agent profile bootstrap files', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    await app.inject({
      method: 'PATCH',
      url: `/api/agents/${agentId}/profile`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { profile: testProfile },
    });

    const syncResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/sync-profile`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(syncResponse.statusCode).toBe(200);

    const profileResponse = await app.inject({
      method: 'GET',
      url: `/api/agents/${agentId}/openclaw-profile`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(profileResponse.statusCode).toBe(200);
    const body = profileResponse.json<{
      files: Array<{ name: string; available: boolean; content: string }>;
      bootstrapFiles: string[];
    }>();

    expect(body.bootstrapFiles).toEqual(['USER.md', 'AGENTS.md', 'IDENTITY.md', 'SOUL.md', 'MEMORY.md', 'BOOTSTRAP.md']);
    expect(body.files.map((file) => file.name)).toEqual(body.bootstrapFiles);
    expect(body.files.every((file) => file.available)).toBe(true);
    expect(body.files.find((file) => file.name === 'IDENTITY.md')?.content).toContain(testProfile.agentName);
    expect(body.files.find((file) => file.name === 'SOUL.md')?.content).toContain('Default language');
    expect(body.files.find((file) => file.name === 'MEMORY.md')?.content).toContain(testProfile.agentName);
    expect(body.files.find((file) => file.name === 'BOOTSTRAP.md')?.content).toContain('Initialization status: complete.');
  });

  it('continues chat when profile file sync fails', async () => {
    gateway.failProfileWrites();
    const userA = await login(app, 'alice');
    await app.inject({
      method: 'PATCH',
      url: `/api/agents/${userA.agent?.id}/profile`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { profile: testProfile },
    });
    const task = await createTask(app, userA.token, 'Continue even if profile sync fails');

    await sendUserMessage(app, userA.token, task.id, task.userInput);

    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>().status).toBe('completed');
    });

    const [messagesResponse, eventsResponse] = await Promise.all([
      app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
      }),
      app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/events`,
        headers: { authorization: `Bearer ${userA.token}` },
      }),
    ]);

    expect(messagesResponse.json<Message[]>().at(-1)?.content).toContain('Continue even if profile sync fails');
    expect(eventsResponse.json<AgentEvent[]>().map((event) => event.type)).toEqual(
      expect.arrayContaining(['agent.profile.sync_skipped', 'agent.answer.created']),
    );
    expect(gateway.calls.map((call) => call.method)).toContain('chat.send');
  });

  it('reuses the user agent for follow-up messages', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Start a research thread');

    await sendUserMessage(app, userA.token, task.id, task.userInput);
    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>().status).toBe('completed');
    });

    await sendUserMessage(app, userA.token, task.id, 'Add implementation risks');
    await waitForCondition(async () => {
      const messagesResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(messagesResponse.json<Message[]>()).toHaveLength(4);
    });

    const agentCreateCalls = gateway.calls.filter((call) => call.method === 'agents.create');
    const chatSendCalls = gateway.calls.filter((call) => call.method === 'chat.send');

    expect(agentCreateCalls).toHaveLength(1);
    expect(chatSendCalls).toHaveLength(2);
  });

  it('projects OpenClaw sessions back into the task list after API state is rebuilt', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Persist this OpenClaw session');

    await sendUserMessage(app, userA.token, task.id, task.userInput);
    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>().status).toBe('completed');
    });

    await app.close();
    app = buildApp(legacyOpenClawTestConfig());
    await app.ready();

    const restoredUser = await login(app, 'alice');
    const restoredTasksResponse = await app.inject({
      method: 'GET',
      url: '/api/tasks',
      headers: { authorization: `Bearer ${restoredUser.token}` },
    });

    expect(restoredTasksResponse.statusCode).toBe(200);
    const restoredTasks = restoredTasksResponse.json<Task[]>();
    expect(restoredTasks.some((item) => item.id === task.id)).toBe(true);
    expect(restoredTasks.find((item) => item.id === task.id)).toMatchObject({
      agentId: restoredUser.agent?.id,
      sessionKey: expect.stringContaining(task.id),
    });
  });

  it('shows the OpenClaw main direct session in the task list', async () => {
    const main = await login(app, 'main');
    await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { authorization: `Bearer ${main.token}` },
      payload: {
        agentId: main.agent?.id,
        title: 'Prime main session',
        userInput: 'Prime main session',
      },
    });
    const gatewayAgentId = main.agent?.gatewayAgentId ?? 'main';
    await gateway.client.request('sessions.create', {
      key: 'main',
      agentId: gatewayAgentId,
      label: 'Main direct session',
    });

    const tasksResponse = await app.inject({
      method: 'GET',
      url: '/api/tasks',
      headers: { authorization: `Bearer ${main.token}` },
    });

    expect(tasksResponse.statusCode).toBe(200);
    expect(tasksResponse.json<Task[]>()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          agentId: main.agent?.id,
          sessionKey: `agent:${gatewayAgentId}:main`,
        }),
      ]),
    );
  });

  it('opens an Agent main task and creates child OpenClaw conversations', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const mainResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/main-task`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(mainResponse.statusCode).toBe(200);
    const mainTask = mainResponse.json<Task>();
    expect(mainTask).toMatchObject({
      userId: userA.user.id,
      agentId,
      status: 'completed',
    });
    expect(mainTask.sessionKey).toMatch(/^agent:gateway-agent-\d+:main$/);

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: 'Follow-up OpenClaw session' },
    });

    expect(conversationResponse.statusCode).toBe(200);
    const childTask = conversationResponse.json<Task>();
    expect(childTask).toMatchObject({
      userId: userA.user.id,
      agentId,
      title: 'Follow-up OpenClaw session',
      status: 'completed',
    });
    expect(childTask.sessionKey).toContain(`task:${childTask.id}`);

    const sessionCreateCalls = gateway.calls.filter((call) => call.method === 'sessions.create');
    expect(sessionCreateCalls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ params: expect.objectContaining({ key: 'main' }) }),
        expect.objectContaining({
          params: expect.objectContaining({
            key: `task:${childTask.id}`,
            parentSessionKey: mainTask.sessionKey,
          }),
        }),
      ]),
    );
  });

  it('restores OpenClaw disk messages with trajectory steps for child sessions', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const mainResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/main-task`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const mainTask = mainResponse.json<Task>();
    const gatewayAgentId = mainTask.sessionKey?.split(':')[1];
    expect(gatewayAgentId).toBeTruthy();

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: 'Disk-backed history' },
    });
    const childTask = conversationResponse.json<Task>();
    const sessionId = 'history-session-1';
    const sessionsDir = join(workspaceRoot, 'agents', gatewayAgentId!, 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(
      join(sessionsDir, 'sessions.json'),
      JSON.stringify({
        [childTask.sessionKey!]: {
          key: childTask.sessionKey,
          sessionId,
          title: childTask.title,
          status: 'completed',
          updatedAt: Date.now(),
          sessionStartedAt: Date.now(),
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(sessionsDir, `${sessionId}.jsonl`),
      [
        JSON.stringify({ type: 'session.started', timestamp: '2026-01-01T00:00:00.000Z' }),
        JSON.stringify({
          type: 'message',
          id: 'u1',
          timestamp: '2026-01-01T00:00:01.000Z',
          message: { role: 'user', content: [{ type: 'text', text: 'Build a report' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'a1',
          timestamp: '2026-01-01T00:00:02.000Z',
          message: {
            role: 'assistant',
            content: [
              { type: 'thinking', text: 'internal thinking must stay hidden' },
              { type: 'text', text: '<tool_call>{"name":"exec","arguments":{"cmd":"secret"}}</tool_call>' },
              { type: 'text', text: 'Report is ready.' },
            ],
          },
        }),
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(sessionsDir, `${sessionId}.trajectory.jsonl`),
      [
        JSON.stringify({ type: 'context.compiled', data: { tokenCount: 123 } }),
        JSON.stringify({ type: 'tool_call', data: { toolName: 'exec', command: 'python report.py', toolCallId: 'call-1' } }),
        JSON.stringify({ type: 'tool_result', data: { toolName: 'write', path: 'outputs/report.md', toolCallId: 'call-2' } }),
      ].join('\n'),
      'utf8',
    );

    const messagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(messagesResponse.statusCode).toBe(200);
    const messages = messagesResponse.json<Message[]>();
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages.at(-1)?.content).toBe('Report is ready.');
    expect(messages.at(-1)?.content).not.toContain('internal thinking');
    expect(messages.at(-1)?.content).not.toContain('tool_call');
    expect(messages.at(-1)?.planSteps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining('exec: python report.py'), status: 'done' }),
        expect.objectContaining({ text: expect.stringContaining('write outputs/report.md'), status: 'done' }),
      ]),
    );

    await sendUserMessage(app, userA.token, childTask.id, 'Continue the same session');

    await waitForCondition(async () => {
      const continuedResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${childTask.id}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      const continued = continuedResponse.json<Message[]>();
      expect(continued.map((message) => message.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
      expect(continued[0]?.content).toBe('Build a report');
      expect(continued[1]?.content).toBe('Report is ready.');
      expect(continued[1]?.planSteps).toEqual(expect.any(Array));
      expect(continued[2]?.content).toBe('Continue the same session');
      expect(continued[3]?.content).toContain('Continue the same session');
    });
  });

  it('deduplicates mirrored OpenClaw disk and local messages', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const mainResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/main-task`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const mainTask = mainResponse.json<Task>();
    const gatewayAgentId = mainTask.sessionKey?.split(':')[1];
    expect(gatewayAgentId).toBeTruthy();

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: 'Mirror-backed history' },
    });
    const childTask = conversationResponse.json<Task>();

    await sendUserMessage(app, userA.token, childTask.id, 'Mirror tool');
    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${childTask.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>().status).toBe('completed');
    });

    const localResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const localMessages = localResponse.json<Message[]>();
    expect(localMessages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(localMessages[1]?.planSteps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining('read: IDENTITY.md'), status: 'done' }),
      ]),
    );

    const sessionId = 'mirrored-session-1';
    const sessionsDir = join(workspaceRoot, 'agents', gatewayAgentId!, 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(
      join(sessionsDir, 'sessions.json'),
      JSON.stringify({
        [childTask.sessionKey!]: {
          key: childTask.sessionKey,
          sessionId,
          title: childTask.title,
          status: 'completed',
          updatedAt: Date.now(),
          sessionStartedAt: Date.now(),
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(sessionsDir, `${sessionId}.jsonl`),
      [
        JSON.stringify({
          type: 'message',
          id: 'disk-user',
          timestamp: new Date(Date.parse(localMessages[0]!.createdAt) + 1_000).toISOString(),
          message: { role: 'user', content: [{ type: 'text', text: localMessages[0]!.content }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'disk-assistant',
          timestamp: new Date(Date.parse(localMessages[1]!.createdAt) + 1_000).toISOString(),
          message: { role: 'assistant', content: [{ type: 'text', text: localMessages[1]!.content }] },
        }),
      ].join('\n'),
      'utf8',
    );

    const mergedResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const merged = mergedResponse.json<Message[]>();

    expect(merged.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(merged.map((message) => message.content)).toEqual(localMessages.map((message) => message.content));
    expect(merged[1]?.parentMessageId).toBe(merged[0]?.id);
    expect(merged[1]?.planSteps).toEqual(localMessages[1]?.planSteps);
  });

  it('keeps live user prompts above parentless disk final answers after refresh', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const mainResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/main-task`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const mainTask = mainResponse.json<Task>();
    const gatewayAgentId = mainTask.sessionKey?.split(':')[1];
    expect(gatewayAgentId).toBeTruthy();

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: 'Parentless final refresh' },
    });
    const childTask = conversationResponse.json<Task>();

    await sendUserMessage(app, userA.token, childTask.id, 'Mirror tool');
    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${childTask.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>().status).toBe('completed');
    });

    const liveResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const liveMessages = liveResponse.json<Message[]>();
    expect(liveMessages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(liveMessages[1]?.planSteps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining('read: IDENTITY.md'), status: 'done' }),
      ]),
    );

    const sessionId = 'parentless-final-refresh-session-1';
    const sessionsDir = join(workspaceRoot, 'agents', gatewayAgentId!, 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(
      join(sessionsDir, 'sessions.json'),
      JSON.stringify({
        [childTask.sessionKey!]: {
          key: childTask.sessionKey,
          sessionId,
          title: childTask.title,
          status: 'completed',
          updatedAt: Date.now(),
          sessionStartedAt: Date.now(),
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(sessionsDir, `${sessionId}.jsonl`),
      [
        JSON.stringify({
          type: 'message',
          id: 'disk-refresh-user',
          timestamp: new Date(Date.parse(liveMessages[0]!.createdAt) + 1_000).toISOString(),
          message: { role: 'user', content: [{ type: 'text', text: liveMessages[0]!.content }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'disk-refresh-assistant',
          timestamp: new Date(Date.parse(liveMessages[1]!.createdAt) + 1_000).toISOString(),
          message: { role: 'assistant', content: [{ type: 'text', text: 'Disk final document is ready.' }] },
        }),
      ].join('\n'),
      'utf8',
    );

    const mergedResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const merged = mergedResponse.json<Message[]>();

    expect(merged.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(merged[0]?.content).toBe(liveMessages[0]?.content);
    expect(merged[1]?.content).toBe('Disk final document is ready.');
    expect(merged[1]?.parentMessageId).toBe(merged[0]?.id);
    expect(merged[1]?.planSteps).toEqual(liveMessages[1]?.planSteps);
  });

  it('restores structured OpenClaw tool calls from session jsonl messages', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const mainResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/main-task`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const mainTask = mainResponse.json<Task>();
    const gatewayAgentId = mainTask.sessionKey?.split(':')[1];
    expect(gatewayAgentId).toBeTruthy();

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: 'Structured tool history' },
    });
    const childTask = conversationResponse.json<Task>();
    const sessionId = 'structured-tool-session-1';
    const sessionsDir = join(workspaceRoot, 'agents', gatewayAgentId!, 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(
      join(sessionsDir, 'sessions.json'),
      JSON.stringify({
        [childTask.sessionKey!]: {
          key: childTask.sessionKey,
          sessionId,
          title: childTask.title,
          status: 'completed',
          updatedAt: Date.now(),
          sessionStartedAt: Date.now(),
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(sessionsDir, `${sessionId}.jsonl`),
      [
        JSON.stringify({
          type: 'message',
          id: 'u-structured',
          timestamp: '2026-01-01T00:00:01.000Z',
          message: { role: 'user', content: [{ type: 'text', text: 'Read config' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'a-tool',
          parentId: 'u-structured',
          timestamp: '2026-01-01T00:00:02.000Z',
          message: {
            role: 'assistant',
            content: [
              { type: 'text', text: 'I will inspect the config.' },
              { type: 'toolCall', id: 'call-read-1', name: 'read', arguments: { path: '/tmp/IDENTITY.md' } },
            ],
          },
        }),
        JSON.stringify({
          type: 'message',
          id: 'r-tool',
          parentId: 'a-tool',
          timestamp: '2026-01-01T00:00:03.000Z',
          message: {
            role: 'toolResult',
            toolCallId: 'call-read-1',
            toolName: 'read',
            content: [{ type: 'text', text: '# IDENTITY\nName: XuanZhi' }],
            isError: false,
          },
        }),
        JSON.stringify({
          type: 'message',
          id: 'a-final',
          parentId: 'r-tool',
          timestamp: '2026-01-01T00:00:04.000Z',
          message: { role: 'assistant', content: [{ type: 'text', text: 'The config says XuanZhi.' }] },
        }),
      ].join('\n'),
      'utf8',
    );

    const messagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const messages = messagesResponse.json<Message[]>();

    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[1]?.content).toContain('I will inspect the config.');
    expect(messages[1]?.content).toContain('The config says XuanZhi.');
    expect(messages[1]?.toolCalls).toEqual([
      expect.objectContaining({
        id: 'call-read-1',
        name: 'read',
        status: 'done',
        result: expect.stringContaining('Name: XuanZhi'),
      }),
    ]);
    expect(messages[1]?.planSteps).toEqual([
      expect.objectContaining({ id: 'call-read-1', text: expect.stringContaining('read: IDENTITY.md') }),
    ]);
  });

  it('keeps the user prompt before its assistant reply when OpenClaw disk timestamps are skewed', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: 'Skewed timestamp history' },
    });
    const childTask = conversationResponse.json<Task>();
    const gatewayAgentId = childTask.sessionKey?.split(':')[1];
    expect(gatewayAgentId).toBeTruthy();

    const sessionId = 'skewed-timestamp-session-1';
    const sessionsDir = join(workspaceRoot, 'agents', gatewayAgentId!, 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(
      join(sessionsDir, 'sessions.json'),
      JSON.stringify({
        [childTask.sessionKey!]: {
          key: childTask.sessionKey,
          sessionId,
          title: childTask.title,
          status: 'completed',
          updatedAt: Date.now(),
          sessionStartedAt: Date.now(),
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(sessionsDir, `${sessionId}.jsonl`),
      [
        JSON.stringify({
          type: 'message',
          id: 'skewed-user',
          timestamp: '2026-01-01T00:00:10.000Z',
          message: { role: 'user', content: [{ type: 'text', text: 'Generate a PQC document' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'skewed-assistant',
          parentId: 'skewed-user',
          timestamp: '2026-01-01T00:00:01.000Z',
          message: { role: 'assistant', content: [{ type: 'text', text: 'I will generate the PQC document.' }] },
        }),
      ].join('\n'),
      'utf8',
    );

    const messagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const messages = messagesResponse.json<Message[]>();

    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[0]?.content).toBe('Generate a PQC document');
    expect(messages[1]?.content).toBe('I will generate the PQC document.');
  });

  it('keeps assistant replies after their preceding disk user message without explicit parent ids', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: 'Parentless disk history' },
    });
    const childTask = conversationResponse.json<Task>();
    const gatewayAgentId = childTask.sessionKey?.split(':')[1];
    expect(gatewayAgentId).toBeTruthy();

    const sessionId = 'parentless-disk-session-1';
    const sessionsDir = join(workspaceRoot, 'agents', gatewayAgentId!, 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(
      join(sessionsDir, 'sessions.json'),
      JSON.stringify({
        [childTask.sessionKey!]: {
          key: childTask.sessionKey,
          sessionId,
          title: childTask.title,
          status: 'completed',
          updatedAt: Date.now(),
          sessionStartedAt: Date.now(),
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(sessionsDir, `${sessionId}.jsonl`),
      [
        JSON.stringify({
          type: 'message',
          id: 'parentless-user',
          timestamp: '2026-01-01T00:00:10.000Z',
          message: { role: 'user', content: [{ type: 'text', text: 'Create a database document' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'parentless-assistant',
          timestamp: '2026-01-01T00:00:01.000Z',
          message: { role: 'assistant', content: [{ type: 'text', text: 'The database document is ready.' }] },
        }),
      ].join('\n'),
      'utf8',
    );

    const messagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const messages = messagesResponse.json<Message[]>();

    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[1]?.parentMessageId).toBe(messages[0]?.id);
  });

  it('merges live assistant messages with disk history by parent user message', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: 'Tool failure merge' },
    });
    const childTask = conversationResponse.json<Task>();

    await sendUserMessage(app, userA.token, childTask.id, 'Explain information tools');
    await waitForCondition(async () => {
      const messagesResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${childTask.id}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      const liveMessages = messagesResponse.json<Message[]>();
      expect(liveMessages.map((message) => message.role)).toEqual(['user', 'assistant']);
    });

    const liveMessagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const liveMessages = liveMessagesResponse.json<Message[]>();
    expect(liveMessages[1]?.parentMessageId).toBe(liveMessages[0]?.id);

    const gatewayAgentId = childTask.sessionKey?.split(':')[1];
    expect(gatewayAgentId).toBeTruthy();
    const sessionId = 'parent-merge-session-1';
    const sessionsDir = join(workspaceRoot, 'agents', gatewayAgentId!, 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    writeFileSync(
      join(sessionsDir, 'sessions.json'),
      JSON.stringify({
        [childTask.sessionKey!]: {
          key: childTask.sessionKey,
          sessionId,
          title: childTask.title,
          status: 'completed',
          updatedAt: Date.now(),
          sessionStartedAt: Date.now(),
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(sessionsDir, `${sessionId}.jsonl`),
      [
        JSON.stringify({
          type: 'message',
          id: 'disk-user-parent',
          timestamp: new Date(Date.parse(liveMessages[0]!.createdAt) + 1_000).toISOString(),
          message: { role: 'user', content: [{ type: 'text', text: liveMessages[0]!.content }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'disk-assistant-parent',
          parentId: 'disk-user-parent',
          timestamp: new Date(Date.parse(liveMessages[1]!.createdAt) + 1_000).toISOString(),
          message: {
            role: 'assistant',
            content: [
              { type: 'text', text: 'Disk answer with real tool state.' },
              { type: 'toolCall', id: 'call-search-failed', name: 'web_search', arguments: { query: 'AI tools' } },
            ],
          },
        }),
        JSON.stringify({
          type: 'message',
          id: 'disk-tool-result-parent',
          parentId: 'disk-assistant-parent',
          timestamp: new Date(Date.parse(liveMessages[1]!.createdAt) + 2_000).toISOString(),
          message: {
            role: 'toolResult',
            toolCallId: 'call-search-failed',
            toolName: 'web_search',
            content: [{ type: 'text', text: '{"status":"error","error":"missing_api_key"}' }],
            isError: true,
          },
        }),
      ].join('\n'),
      'utf8',
    );

    const mergedResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const mergedMessages = mergedResponse.json<Message[]>();

    expect(mergedMessages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(mergedMessages[1]?.content).toBe('Disk answer with real tool state.');
    expect(mergedMessages[1]?.toolCalls).toEqual([
      expect.objectContaining({
        id: 'call-search-failed',
        name: 'web_search',
        status: 'error',
        result: expect.stringContaining('missing_api_key'),
      }),
    ]);
    expect(mergedMessages[1]?.planSteps).toEqual([
      expect.objectContaining({ id: 'call-search-failed', status: 'error' }),
    ]);
  });

  it('keeps delayed realtime tool failures visible without waiting for disk refresh', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Realtime failed tool');

    await sendUserMessage(app, userA.token, task.id, task.userInput);

    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>().status).toBe('completed');
    });

    const messagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const messages = messagesResponse.json<Message[]>();

    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[1]?.planSteps).toEqual([
      expect.objectContaining({
        id: 'tool-realtime-fail',
        text: expect.stringContaining('web_search'),
        status: 'error',
      }),
    ]);
    expect(messages[1]?.toolCalls).toEqual([
      expect.objectContaining({
        id: 'tool-realtime-fail',
        name: 'web_search',
        arguments: expect.objectContaining({ query: 'latest docs' }),
        result: expect.stringContaining('missing_api_key'),
        status: 'error',
        isError: true,
      }),
    ]);
  });

  it('backfills tool failures from OpenClaw disk history without replacing streamed text', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Disk failed tool');

    await sendUserMessage(app, userA.token, task.id, task.userInput);

    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>().status).toBe('completed');
    });

    const messagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const messages = messagesResponse.json<Message[]>();
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[1]?.content).toBe('OpenClaw response: Disk failed tool');
    expect(messages[1]?.toolCalls).toEqual([
      expect.objectContaining({
        id: 'tool-disk-fail',
        name: 'web_fetch',
        status: 'error',
        result: expect.stringContaining('blocked'),
      }),
    ]);
    expect(messages[1]?.planSteps).toEqual([
      expect.objectContaining({
        id: 'tool-disk-fail',
        text: expect.stringContaining('web_fetch'),
        status: 'error',
      }),
    ]);
  });

  it('surfaces disk tool failures while a run is still streaming', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Disk failed tool');

    await sendUserMessage(app, userA.token, task.id, task.userInput);

    await waitForCondition(async () => {
      const messagesResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      const messages = messagesResponse.json<Message[]>();
      expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
      expect(messages[1]?.content).toBe('Runtime disk answer.');
      expect(messages[1]?.toolCalls).toEqual([
        expect.objectContaining({
          id: 'tool-disk-fail',
          name: 'web_fetch',
          status: 'error',
          result: expect.stringContaining('blocked'),
        }),
      ]);
      expect(messages[1]?.planSteps).toEqual([
        expect.objectContaining({
          id: 'tool-disk-fail',
          text: expect.stringContaining('web_fetch'),
          status: 'error',
        }),
      ]);
    });
  });

  it('creates repeated default conversations with unique OpenClaw labels', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const createConversation = () => app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: '新对话' },
    });

    const firstResponse = await createConversation();
    const secondResponse = await createConversation();

    expect(firstResponse.statusCode).toBe(200);
    expect(secondResponse.statusCode).toBe(200);
    expect(firstResponse.json<Task>().title).toBe('新对话');
    expect(secondResponse.json<Task>().title).toBe('新对话');

    const childSessionCalls = gateway.calls.filter((call) => (
      call.method === 'sessions.create'
      && (call.params as { key?: string }).key?.startsWith('task:')
    ));
    const labels = childSessionCalls.map((call) => (call.params as { label?: string }).label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('sends the first user message through a newly created child conversation', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: '新对话' },
    });

    expect(conversationResponse.statusCode).toBe(200);
    const childTask = conversationResponse.json<Task>();

    const tasksResponse = await app.inject({
      method: 'GET',
      url: '/api/tasks',
      headers: { authorization: `Bearer ${userA.token}` },
    });
    expect(tasksResponse.json<Task>().find((task) => task.id === childTask.id)?.title).toBe('新对话');

    await sendUserMessage(app, userA.token, childTask.id, '请测试这个新建会话');

    await waitForCondition(() => {
      const chatSendCall = gateway.calls.find((call) => call.method === 'chat.send');
      expect(chatSendCall?.params).toMatchObject({
        sessionKey: childTask.sessionKey,
        message: '请测试这个新建会话',
      });
    });

    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${childTask.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>()).toMatchObject({
        id: childTask.id,
        title: '请测试这个新建会话',
        status: 'completed',
      });
    });
  });

  it('accepts OpenClaw final chat events without a sessionKey field', async () => {
    const userA = await login(app, 'alice');
    const agentId = userA.agent?.id;
    expect(agentId).toBeTruthy();

    const conversationResponse = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/conversations`,
      headers: { authorization: `Bearer ${userA.token}` },
      payload: { title: '新对话' },
    });
    const childTask = conversationResponse.json<Task>();

    await sendUserMessage(app, userA.token, childTask.id, '无 sessionKey 事件也应该完成');

    await waitForCondition(async () => {
      const taskResponse = await app.inject({
        method: 'GET',
        url: `/api/tasks/${childTask.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(taskResponse.json<Task>()).toMatchObject({
        id: childTask.id,
        status: 'completed',
      });
    });

    const messagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${childTask.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    expect(messagesResponse.json<Message[]>().at(-1)?.content).toContain('无 sessionKey 事件也应该完成');
  });

  it('blocks cross-user access to Agent session management routes', async () => {
    const userA = await login(app, 'alice');
    const userB = await login(app, 'bob');

    const rejectedMainTask = await app.inject({
      method: 'POST',
      url: `/api/agents/${userA.agent?.id}/main-task`,
      headers: { authorization: `Bearer ${userB.token}` },
    });

    const rejectedConversation = await app.inject({
      method: 'POST',
      url: `/api/agents/${userA.agent?.id}/conversations`,
      headers: { authorization: `Bearer ${userB.token}` },
      payload: { title: 'Cross-user attempt' },
    });

    expect(rejectedMainTask.statusCode).toBe(404);
    expect(rejectedConversation.statusCode).toBe(404);
  });

  it('serves the built-in file-backed skill catalog without the global OpenClaw skill gateway', async () => {
    const userA = await login(app, 'alice');
    const response = await app.inject({
      method: 'GET',
      url: '/api/skills/catalog',
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<{ results: Array<{ slug: string; source?: string; skillMarkdown?: string }> }>().results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ slug: 'email-drafting-assistant', source: 'builtin' }),
      ]),
    );
    expect(response.json<{ results: Array<{ skillMarkdown?: string }> }>().results[0]).not.toHaveProperty('skillMarkdown');
    expect(gateway.calls.some((call) => call.method.startsWith('skills.'))).toBe(false);
  });

  it('serves built-in skill detail previews without exposing full instructions', async () => {
    const userA = await login(app, 'alice');
    const response = await app.inject({
      method: 'GET',
      url: '/api/skills/catalog/email-drafting-assistant',
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      slug: 'email-drafting-assistant',
      source: 'builtin',
      name: expect.any(String),
      summary: expect.any(String),
    });
    expect(response.json()).not.toHaveProperty('skillMarkdown');
    expect(response.json()).not.toHaveProperty('markdownOverview');
    expect(response.json()).not.toHaveProperty('markdownSections');
    expect(gateway.calls.some((call) => call.method.startsWith('skills.'))).toBe(false);
  });

  it('scans plugin and tool extension folders for capability registration', async () => {
    const userA = await login(app, 'alice');
    const response = await app.inject({
      method: 'GET',
      url: '/api/capabilities/extensions',
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<{ results: Array<{ kind: string; slug: string; description: string }> }>().results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'plugin', slug: 'workspace-artifacts' }),
        expect.objectContaining({ kind: 'tool', slug: 'mail-connector' }),
      ]),
    );
  });

  it('registers plugin and tool extensions into the owning agent sidecar', async () => {
    const requests: Array<{ url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      requests.push({ url, body });
      if (url.endsWith('/agent/extensions')) {
        return new Response(JSON.stringify({ ok: true, extensions: [] }), { status: 200 });
      }
      if (url.endsWith('/agent/extensions/register')) {
        return new Response(JSON.stringify({
          ok: true,
          registered: body,
          extensions: [body],
        }), { status: 201 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const extensionApp = buildApp(testAppConfig({
      features: {
        pwa: false,
        desktopShell: false,
        runtimeContainers: false,
      },
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://sidecar.test',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: false,
      },
    }));
    await extensionApp.ready();

    try {
      const userA = await login(extensionApp, 'alice');
      const response = await extensionApp.inject({
        method: 'POST',
        url: `/api/agents/${userA.agent?.id}/extensions/register`,
        headers: { authorization: `Bearer ${userA.token}` },
        payload: { kind: 'tool', slug: 'mail-connector' },
      });

      expect(response.statusCode).toBe(201);
      expect(requests.find((request) => request.url.endsWith('/agent/extensions/register'))?.body).toMatchObject({
        kind: 'tool',
        slug: 'mail-connector',
        name: '邮箱连接器',
        inputSchema: expect.objectContaining({ type: 'object' }),
        outputSchema: expect.objectContaining({ type: 'object' }),
        permissions: expect.arrayContaining([
          expect.objectContaining({ scope: 'mail.read' }),
          expect.objectContaining({ scope: 'mail.send' }),
        ]),
        confirmation: expect.objectContaining({
          required: true,
          riskLevel: 'high',
        }),
        runtime: expect.objectContaining({
          implemented: false,
        }),
      });
    } finally {
      await extensionApp.close();
    }
  });

  it('unregisters plugin and tool extensions from the owning agent sidecar', async () => {
    const requests: Array<{ method?: string; url: string }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method, url });
      if (url.endsWith('/agent/extensions/tool/mail-connector')) {
        return new Response(JSON.stringify({
          ok: true,
          removed: { kind: 'tool', slug: 'mail-connector' },
          extensions: [],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const extensionApp = buildApp(testAppConfig({
      features: {
        pwa: false,
        desktopShell: false,
        runtimeContainers: false,
      },
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://sidecar.test',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: false,
      },
    }));
    await extensionApp.ready();

    try {
      const userA = await login(extensionApp, 'alice');
      const response = await extensionApp.inject({
        method: 'DELETE',
        url: `/api/agents/${userA.agent?.id}/extensions/tool/mail-connector`,
        headers: { authorization: `Bearer ${userA.token}` },
      });

      expect(response.statusCode).toBe(200);
      expect(requests).toContainEqual({
        method: 'DELETE',
        url: 'http://sidecar.test/agent/extensions/tool/mail-connector',
      });
      expect(response.json()).toMatchObject({
        removed: { kind: 'tool', slug: 'mail-connector' },
        extensions: [],
      });
    } finally {
      await extensionApp.close();
    }
  });

  it('forwards bundle dependency sync results from the owning agent sidecar', async () => {
    const requests: Array<{ url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      requests.push({ url, body });
      if (url.endsWith('/agent/bundles/install')) {
        return new Response(JSON.stringify({
          ok: true,
          installed: body,
          bundles: [body],
          installedSkill: {
            slug: `bundle-${body?.slug}`,
            name: `${body?.name}模板`,
            version: body?.version,
          },
          installedTemplateSkill: {
            slug: `bundle-${body?.slug}`,
            name: `${body?.name}模板`,
            version: body?.version,
          },
          installedSkills: [
            { slug: 'complex-task-orchestrator', name: '复杂任务编排器', version: '1.0.0' },
          ],
          registeredExtensions: [
            { kind: 'tool', slug: 'table-profiler', name: '表格画像工具', version: '0.1.0' },
          ],
          skipped: [
            { kind: 'plugin', slug: 'workspace-artifacts', status: 'not-implemented' },
          ],
          missing: [],
          failed: [],
        }), { status: 201 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const bundleApp = buildApp(testAppConfig({
      features: {
        pwa: false,
        desktopShell: false,
        runtimeContainers: false,
      },
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://sidecar.test',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: false,
      },
    }));
    await bundleApp.ready();

    try {
      const userA = await login(bundleApp, 'alice');
      const response = await bundleApp.inject({
        method: 'POST',
        url: `/api/agents/${userA.agent?.id}/bundles/install`,
        headers: { authorization: `Bearer ${userA.token}` },
        payload: { slug: 'developer-delivery-suite' },
      });

      expect(response.statusCode).toBe(201);
      expect(requests.find((request) => request.url.endsWith('/agent/bundles/install'))?.body).toMatchObject({
        slug: 'developer-delivery-suite',
        dependencies: expect.objectContaining({
          skills: expect.arrayContaining(['complex-task-orchestrator']),
          tools: expect.arrayContaining(['table-profiler']),
          plugins: expect.arrayContaining(['workspace-artifacts']),
        }),
      });
      expect(response.json()).toMatchObject({
        installedTemplateSkill: expect.objectContaining({ slug: 'bundle-developer-delivery-suite' }),
        installedSkills: [
          expect.objectContaining({ slug: 'complex-task-orchestrator' }),
        ],
        registeredExtensions: [
          expect.objectContaining({ kind: 'tool', slug: 'table-profiler' }),
        ],
        skipped: [
          expect.objectContaining({ kind: 'plugin', slug: 'workspace-artifacts', status: 'not-implemented' }),
        ],
      });
    } finally {
      await bundleApp.close();
    }
  });

  it('uninstalls bundle records through the owning agent sidecar', async () => {
    const requests: Array<{ method?: string; url: string }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method, url });
      if (url.endsWith('/agent/bundles/developer-delivery-suite')) {
        return new Response(JSON.stringify({
          ok: true,
          removed: { slug: 'developer-delivery-suite' },
          removedSkill: { slug: 'bundle-developer-delivery-suite' },
          bundles: [],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const bundleApp = buildApp(testAppConfig({
      features: {
        pwa: false,
        desktopShell: false,
        runtimeContainers: false,
      },
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://sidecar.test',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: false,
      },
    }));
    await bundleApp.ready();

    try {
      const userA = await login(bundleApp, 'alice');
      const response = await bundleApp.inject({
        method: 'DELETE',
        url: `/api/agents/${userA.agent?.id}/bundles/developer-delivery-suite`,
        headers: { authorization: `Bearer ${userA.token}` },
      });

      expect(response.statusCode).toBe(200);
      expect(requests).toContainEqual({
        method: 'DELETE',
        url: 'http://sidecar.test/agent/bundles/developer-delivery-suite',
      });
      expect(response.json()).toMatchObject({
        removed: { slug: 'developer-delivery-suite' },
        removedSkill: { slug: 'bundle-developer-delivery-suite' },
        bundles: [],
      });
    } finally {
      await bundleApp.close();
    }
  });

  it('treats older sidecars without extension endpoints as unsupported instead of fatal', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith('/agent/extensions')) {
        return new Response(JSON.stringify({ ok: false, error: 'not found' }), { status: 404 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const extensionApp = buildApp(testAppConfig({
      features: {
        pwa: false,
        desktopShell: false,
        runtimeContainers: false,
      },
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://old-sidecar.test',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: false,
      },
    }));
    await extensionApp.ready();

    try {
      const userA = await login(extensionApp, 'alice');
      const response = await extensionApp.inject({
        method: 'GET',
        url: `/api/agents/${userA.agent?.id}/extensions`,
        headers: { authorization: `Bearer ${userA.token}` },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        ok: false,
        unsupported: true,
        extensions: [],
      });
    } finally {
      await extensionApp.close();
    }
  });

  it('installs built-in file-backed skills into the owning agent sidecar and starts an unprepared container', async () => {
    const requests: Array<{ url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      requests.push({ url, body });
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
      }
      if (url.endsWith('/agent/skills')) {
        return new Response(JSON.stringify({ ok: true, skills: [] }), { status: 200 });
      }
      if (url.endsWith('/agent/skills/install')) {
        return new Response(JSON.stringify({
          ok: true,
          installed: {
            slug: body?.slug,
            name: body?.name,
            version: body?.version,
            enabled: true,
          },
          skills: [{
            slug: body?.slug,
            name: body?.name,
            version: body?.version,
            enabled: true,
          }],
        }), { status: 201 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const fakeHostRuntime = new FakeHostRuntime();
    const skillApp = buildApp(testAppConfig({
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: undefined,
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: true,
      },
    }), {
      hostRuntime: fakeHostRuntime,
    });
    await skillApp.ready();

    try {
      const userA = await login(skillApp, 'alice');
      const response = await skillApp.inject({
        method: 'POST',
        url: `/api/agents/${userA.agent?.id}/skills/install`,
        headers: { authorization: `Bearer ${userA.token}` },
        payload: { slug: 'email-drafting-assistant' },
      });

      expect(response.statusCode).toBe(201);
      expect(fakeHostRuntime.created).toHaveLength(1);
      expect(fakeHostRuntime.started).toHaveLength(1);
      expect(requests.some((request) => request.url.includes(fakeHostRuntime.started[0]) && request.url.endsWith('/agent/skills/install'))).toBe(true);
      expect(requests.find((request) => request.url.endsWith('/agent/skills/install'))?.body).toMatchObject({
        slug: 'email-drafting-assistant',
        skillMarkdown: expect.stringContaining('#'),
      });
      expect(gateway.calls.some((call) => call.method.startsWith('skills.'))).toBe(false);
    } finally {
      await skillApp.close();
    }
  });

  it('blocks users from installing skills on another user agent', async () => {
    const userA = await login(app, 'alice');
    const userB = await login(app, 'bob');

    const response = await app.inject({
      method: 'POST',
      url: `/api/agents/${userA.agent?.id}/skills/install`,
      headers: { authorization: `Bearer ${userB.token}` },
      payload: { slug: 'paper-reading-assistant' },
    });

    expect(response.statusCode).toBe(404);
  });

  it('uninstalls skills from the owning agent sidecar', async () => {
    const requests: Array<{ method?: string; url: string }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method, url });
      if (url.endsWith('/agent/skills/email-drafting-assistant')) {
        return new Response(JSON.stringify({
          ok: true,
          removed: { slug: 'email-drafting-assistant', name: '邮件处理助手', version: '1.1.0' },
          skills: [],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, skills: [] }), { status: 200 });
    }) as typeof fetch;

    const skillApp = buildApp(testAppConfig({
      features: {
        pwa: false,
        desktopShell: false,
        runtimeContainers: false,
      },
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: 'http://sidecar.test',
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: false,
      },
    }));
    await skillApp.ready();

    try {
      const userA = await login(skillApp, 'alice');
      const response = await skillApp.inject({
        method: 'DELETE',
        url: `/api/agents/${userA.agent?.id}/skills/email-drafting-assistant`,
        headers: { authorization: `Bearer ${userA.token}` },
      });

      expect(response.statusCode).toBe(200);
      expect(requests).toEqual(expect.arrayContaining([
        expect.objectContaining({
          method: 'DELETE',
          url: 'http://sidecar.test/agent/skills/email-drafting-assistant',
        }),
      ]));
    } finally {
      await skillApp.close();
    }
  });

  it('stores per-agent model settings through the owning sidecar without returning the api key', async () => {
    const requests: Array<{ url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      requests.push({ url, body });
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({ ok: true, runtimeType: 'openclaw' }), { status: 200 });
      }
      if (url.endsWith('/agent/model')) {
        return new Response(JSON.stringify({
          ok: true,
          modelProvider: body?.provider,
          baseUrl: body?.baseUrl,
          model: body?.model,
          apiKeyConfigured: Boolean(body?.apiKey),
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const fakeHostRuntime = new FakeHostRuntime();
    const modelApp = buildApp(testAppConfig({
      runtime: {
        defaultType: 'sidecar',
        sidecarUrl: undefined,
        sidecarRequestTimeoutMs: 5_000,
        provisionOnRegister: false,
        startProvisionedContainers: true,
      },
    }), {
      hostRuntime: fakeHostRuntime,
    });
    await modelApp.ready();

    try {
      const userA = await login(modelApp, 'alice');
      const response = await modelApp.inject({
        method: 'PATCH',
        url: `/api/agents/${userA.agent?.id}/model`,
        headers: { authorization: `Bearer ${userA.token}` },
        payload: {
          provider: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1',
          apiKey: 'secret-key',
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        provider: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1',
        apiKeyConfigured: true,
      });
      expect(JSON.stringify(response.json())).not.toContain('secret-key');
      expect(fakeHostRuntime.created).toHaveLength(1);
      expect(fakeHostRuntime.started).toHaveLength(1);
      expect(requests.find((request) => request.url.endsWith('/agent/model'))?.body).toMatchObject({
        provider: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1',
        apiKey: 'secret-key',
      });
    } finally {
      await modelApp.close();
    }
  });

  it('returns model options from platform config and local vLLM discovery without secrets', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({
          data: [{ id: 'local-qwen-test' }, { id: 'local-coder-test' }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const modelOptionsApp = buildApp(testAppConfig({
      modelProvider: {
        type: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:8000/v1',
        model: 'fallback-model',
      },
    }));
    await modelOptionsApp.ready();

    try {
      const userA = await login(modelOptionsApp, 'alice');
      const response = await modelOptionsApp.inject({
        method: 'GET',
        url: '/api/models/options',
        headers: { authorization: `Bearer ${userA.token}` },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.defaultConfig).toMatchObject({
        provider: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:8000/v1',
        model: 'fallback-model',
        apiKeyConfigured: false,
      });
      expect(body.local).toMatchObject({
        key: 'local-vllm',
        available: true,
        model: 'local-qwen-test',
        modelIds: ['local-qwen-test', 'local-coder-test'],
      });
      expect(body.presets.find((preset: { key: string }) => preset.key === 'openai')?.model).toBe('');
      expect(body.presets.find((preset: { key: string }) => preset.key === 'deepseek')?.model).toBe('');
      expect(body.presets.find((preset: { key: string }) => preset.key === 'siliconflow')?.model).toBe('');
      expect(body.presets.some((preset: { key: string }) => preset.key === 'custom')).toBe(true);
      expect(JSON.stringify(body)).not.toContain('secret');
    } finally {
      await modelOptionsApp.close();
    }
  });

  it('probes provider model lists with the supplied API key without returning the key', async () => {
    const fetchCalls: Array<{ url: string; headers?: HeadersInit }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      fetchCalls.push({ url: String(input), headers: init?.headers });
      return new Response(JSON.stringify({
        data: [{ id: 'real-model-a' }, { id: 'real-model-b' }],
      }), { status: 200 });
    }) as typeof fetch;

    const modelProbeApp = buildApp(testAppConfig());
    await modelProbeApp.ready();

    try {
      const userA = await login(modelProbeApp, 'alice');
      const response = await modelProbeApp.inject({
        method: 'POST',
        url: '/api/models/probe',
        headers: { authorization: `Bearer ${userA.token}` },
        payload: {
          provider: 'openai-compatible',
          baseUrl: 'https://api.example.com/v1/',
          apiKey: 'real-key',
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        available: true,
        provider: 'openai-compatible',
        baseUrl: 'https://api.example.com/v1',
        modelIds: ['real-model-a', 'real-model-b'],
      });
      expect(fetchCalls[0]).toMatchObject({
        url: 'https://api.example.com/v1/models',
      });
      expect(fetchCalls[0]?.headers).toMatchObject({
        authorization: 'Bearer real-key',
      });
      expect(JSON.stringify(response.json())).not.toContain('real-key');
    } finally {
      await modelProbeApp.close();
    }
  });

  it('reports invalid provider API keys as a probe failure without leaking the key', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'bad key' }), { status: 401 })) as typeof fetch;

    const modelProbeApp = buildApp(testAppConfig());
    await modelProbeApp.ready();

    try {
      const userA = await login(modelProbeApp, 'alice');
      const response = await modelProbeApp.inject({
        method: 'POST',
        url: '/api/models/probe',
        headers: { authorization: `Bearer ${userA.token}` },
        payload: {
          provider: 'openai-compatible',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'wrong-key',
        },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        available: false,
        provider: 'openai-compatible',
        baseUrl: 'https://api.example.com/v1',
        modelIds: [],
      });
      expect(response.json().reason).toContain('API Key');
      expect(JSON.stringify(response.json())).not.toContain('wrong-key');
    } finally {
      await modelProbeApp.close();
    }
  });

  it('rejects cross-user stream access', async () => {
    const userA = await login(app, 'alice');
    const userB = await login(app, 'bob');
    const task = await createTask(app, userA.token, 'Private task');

    const rejectedStream = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/stream?token=${encodeURIComponent(userB.token)}`,
    });

    expect(rejectedStream.statusCode).toBe(404);
  });

  it('accepts plugin writes with service token and ignores spoofed userId in payloads', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Generate project plan');

    const eventResponse = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/events`,
      headers: {
        authorization: 'Bearer dev-token',
      },
      payload: {
        userId: 'user_b',
        type: 'plugin.event',
        title: 'Plugin event',
        status: 'success',
      },
    });

    expect(eventResponse.statusCode).toBe(201);
    expect(eventResponse.json<AgentEvent>()).toMatchObject({
      userId: userA.user.id,
      taskId: task.id,
      title: 'Plugin event',
    });
  });

  it('starts multiple tasks for an OpenClaw session using service auth', async () => {
    const userA = await login(app, 'main');
    const sessionKey = `agent:${userA.agent?.gatewayAgentId}:main`;

    const firstResponse = await app.inject({
      method: 'POST',
      url: '/api/openclaw/tasks/start',
      headers: {
        authorization: 'Bearer dev-token',
      },
      payload: {
        sessionKey,
        title: 'Artifact needed',
        summary: 'Need an artifact',
        userId: 'spoofed-user',
      },
    });
    const secondResponse = await app.inject({
      method: 'POST',
      url: '/api/openclaw/tasks/start',
      headers: {
        authorization: 'Bearer dev-token',
      },
      payload: {
        sessionKey,
        title: 'Another artifact needed',
      },
    });

    expect(firstResponse.statusCode).toBe(201);
    expect(secondResponse.statusCode).toBe(201);
    expect(firstResponse.json<Task>()).toMatchObject({
      userId: userA.user.id,
      agentId: userA.agent?.id,
      sessionKey,
      title: 'Artifact needed',
    });
    expect(firstResponse.json<Task>().userId).not.toBe('spoofed-user');
    expect(secondResponse.json<Task>()).toMatchObject({
      userId: userA.user.id,
      agentId: userA.agent?.id,
      sessionKey,
      title: 'Another artifact needed',
    });
    expect(secondResponse.json<Task>().id).not.toBe(firstResponse.json<Task>().id);
  });

  it('rejects starting a task for an unknown OpenClaw agent session', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/openclaw/tasks/start',
      headers: {
        authorization: 'Bearer dev-token',
      },
      payload: {
        sessionKey: 'agent:unknown-agent:main',
        title: 'Unknown agent task',
      },
    });

    expect(response.statusCode).toBe(404);
  });

  it('serves generated workspace files for the owning task and blocks unsafe access', async () => {
    const userA = await login(app, 'alice');
    const userB = await login(app, 'bob');
    const task = await createTask(app, userA.token, 'Generate files');
    const workspace = userA.agent?.workspace;

    expect(workspace).toBeTruthy();
    mkdirSync(join(workspace!, 'outputs'), { recursive: true });
    writeFileSync(join(workspace!, 'outputs', 'report.md'), '# 报告\n\n内容', 'utf8');
    writeFileSync(join(workspace!, 'outputs', 'chart.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');
    writeFileSync(join(workspace!, 'outputs', 'page.html'), '<script>alert(1)</script>', 'utf8');

    const download = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/files?path=${encodeURIComponent('outputs/report.md')}`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(download.statusCode).toBe(200);
    expect(download.headers['content-disposition']).toContain('attachment');
    expect(download.body).toContain('# 报告');

    const preview = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/files?path=${encodeURIComponent('outputs/chart.svg')}&inline=1&token=${encodeURIComponent(userA.token)}`,
    });

    expect(preview.statusCode).toBe(200);
    expect(preview.headers['content-type']).toContain('image/svg+xml');
    expect(preview.headers['content-disposition']).toContain('inline');
    expect(preview.headers['x-content-type-options']).toBe('nosniff');

    const htmlDownload = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/files?path=${encodeURIComponent('outputs/page.html')}&inline=1`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(htmlDownload.statusCode).toBe(200);
    expect(htmlDownload.headers['content-disposition']).toContain('attachment');

    const traversal = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/files?path=${encodeURIComponent('../report.md')}`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(traversal.statusCode).toBe(400);

    const crossUser = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/files?path=${encodeURIComponent('outputs/report.md')}`,
      headers: { authorization: `Bearer ${userB.token}` },
    });

    expect(crossUser.statusCode).toBe(404);
  });

  it('lists task file assets on a separate route without changing generated file downloads', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Collect generated files');
    const workspace = userA.agent?.workspace;

    expect(workspace).toBeTruthy();
    mkdirSync(join(workspace!, 'outputs'), { recursive: true });
    writeFileSync(join(workspace!, 'outputs', 'report.md'), '# Report', 'utf8');

    const uploadResponse = await app.inject({
      method: 'POST',
      url: '/api/files/upload',
      headers: { authorization: `Bearer ${userA.token}` },
      payload: {
        name: 'notes.md',
        title: 'Research notes',
        content: '# Notes\n\nImportant context',
        mimeType: 'text/markdown',
        category: 'documents',
        taskId: task.id,
      },
    });

    expect(uploadResponse.statusCode).toBe(201);

    const listResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/file-assets`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(listResponse.statusCode).toBe(200);
    expect(listResponse.json<Array<{ name: string; workspacePath: string }>>()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: expect.stringMatching(/notes.*\.md$/),
          workspacePath: expect.stringMatching(/notes.*\.md$/),
        }),
      ]),
    );

    const downloadResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/files?path=${encodeURIComponent('outputs/report.md')}`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(downloadResponse.statusCode).toBe(200);
    expect(downloadResponse.body).toContain('# Report');
  });

  it('only serves PDF file assets inline', async () => {
    const userA = await login(app, 'alice');
    const htmlUpload = await app.inject({
      method: 'POST',
      url: '/api/files/upload',
      headers: { authorization: `Bearer ${userA.token}` },
      payload: {
        name: 'page.html',
        content: '<script>alert(1)</script>',
        mimeType: 'text/html',
      },
    });
    const pdfUpload = await app.inject({
      method: 'POST',
      url: '/api/files/upload',
      headers: { authorization: `Bearer ${userA.token}` },
      payload: {
        name: 'report.pdf',
        content: '%PDF-1.7',
        mimeType: 'application/pdf',
      },
    });
    const html = htmlUpload.json<FileAsset>();
    const pdf = pdfUpload.json<FileAsset>();

    const [htmlDownload, pdfDownload] = await Promise.all([
      app.inject({
        method: 'GET',
        url: `/api/files/${html.id}/download?inline=1`,
        headers: { authorization: `Bearer ${userA.token}` },
      }),
      app.inject({
        method: 'GET',
        url: `/api/files/${pdf.id}/download?inline=1`,
        headers: { authorization: `Bearer ${userA.token}` },
      }),
    ]);

    expect(htmlDownload.headers['content-disposition']).toContain('attachment');
    expect(pdfDownload.headers['content-disposition']).toContain('inline');
  });

  it('does not import mentioned files outside the agent workspace', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Mention an unsafe file');
    writeFileSync(join(workspaceRoot, 'outside-secret.txt'), 'outside secret', 'utf8');

    await sendUserMessage(app, userA.token, task.id, 'Mention foo/../../outside-secret.txt');

    await waitForCondition(async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(response.json<Task>().status).toBe('completed');
    });
    const filesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/file-assets`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(filesResponse.json<FileAsset[]>()).toEqual([]);
  });

  it('does not import workspace symlinks that point outside the workspace', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Mention a linked file');
    const workspace = userA.agent!.workspace;
    const outsidePath = join(workspaceRoot, 'linked-secret.txt');
    mkdirSync(workspace, { recursive: true });
    writeFileSync(outsidePath, 'linked outside secret', 'utf8');
    try {
      symlinkSync(outsidePath, join(workspace, 'outside-link.txt'));
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? (error as { code?: string }).code : undefined;
      if (code === 'EPERM') {
        return;
      }
      throw error;
    }

    await sendUserMessage(app, userA.token, task.id, 'outside-link.txt');

    await waitForCondition(async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(response.json<Task>().status).toBe('completed');
    });
    const filesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/file-assets`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(filesResponse.json<FileAsset[]>()).toEqual([]);
  });

  it('imports only allowed generated files and skips OpenClaw profile files', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Create filtered workspace files');

    await sendUserMessage(app, userA.token, task.id, 'Create filtered workspace files');

    await waitForCondition(async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/file-assets`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(response.json<FileAsset[]>()).toHaveLength(1);
    });
    const filesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/file-assets`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const messagesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/messages`,
      headers: { authorization: `Bearer ${userA.token}` },
    });
    const assistantMessage = messagesResponse.json<Message[]>().find((message) => message.role === 'assistant');

    expect(filesResponse.json<FileAsset[]>()).toEqual([
      expect.objectContaining({
        title: 'report.pdf',
        source: 'workspace_imported',
        messageId: assistantMessage?.id,
      }),
    ]);
  });

  it('keeps generated files with the same basename from different paths', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Create duplicate reports');

    await sendUserMessage(app, userA.token, task.id, 'Create duplicate reports');

    await waitForCondition(async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/file-assets`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(response.json<FileAsset[]>()).toHaveLength(2);
    });
    const filesResponse = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/file-assets`,
      headers: { authorization: `Bearer ${userA.token}` },
    });

    expect(filesResponse.json<FileAsset[]>().map((file) => file.summary).sort()).toEqual([
      'OpenClaw workspace 文件: first/report.txt',
      'OpenClaw workspace 文件: second/report.txt',
    ]);
  });

  it('creates a new version when a generated workspace path changes', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Create report versions');

    await sendUserMessage(app, userA.token, task.id, 'Create report v1');
    let firstFile: FileAsset | undefined;
    await waitForCondition(async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/tasks/${task.id}/file-assets`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      firstFile = response.json<FileAsset[]>()[0];
      expect(firstFile?.version).toBe(1);
    });

    await sendUserMessage(app, userA.token, task.id, 'Create report v2');

    await waitForCondition(async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/files/${firstFile!.id}/versions`,
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(response.json<FileAsset[]>().map((file) => file.version)).toEqual([2, 1]);
    });
  });

  it('serializes OpenClaw runs that share an agent workspace', async () => {
    const userA = await login(app, 'alice');
    const slowTask = await createTask(app, userA.token, 'Slow workspace run');
    const fastTask = await createTask(app, userA.token, 'Fast workspace run');

    await sendUserMessage(app, userA.token, slowTask.id, 'Slow workspace run');
    await sendUserMessage(app, userA.token, fastTask.id, 'Fast workspace run');

    await waitForCondition(() => {
      expect(gateway.calls.filter((call) => call.method === 'chat.send')).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(gateway.calls.filter((call) => call.method === 'chat.send')).toHaveLength(1);

    await waitForCondition(async () => {
      const [slowResponse, fastResponse] = await Promise.all([
        app.inject({
          method: 'GET',
          url: `/api/tasks/${slowTask.id}/file-assets`,
          headers: { authorization: `Bearer ${userA.token}` },
        }),
        app.inject({
          method: 'GET',
          url: `/api/tasks/${fastTask.id}/file-assets`,
          headers: { authorization: `Bearer ${userA.token}` },
        }),
      ]);
      expect(slowResponse.json<FileAsset[]>().map((file) => file.title)).toEqual(['slow.txt']);
      expect(fastResponse.json<FileAsset[]>().map((file) => file.title)).toEqual(['fast.txt']);
    });
  });

  it('stores context file ids and sends file context through the OpenClaw session', async () => {
    const userA = await login(app, 'alice');
    const task = await createTask(app, userA.token, 'Use a context file');

    const uploadResponse = await app.inject({
      method: 'POST',
      url: '/api/files/upload',
      headers: { authorization: `Bearer ${userA.token}` },
      payload: {
        name: 'brief.md',
        title: 'Brief',
        content: 'Use this brief as source material.',
        mimeType: 'text/markdown',
        taskId: task.id,
      },
    });
    expect(uploadResponse.statusCode).toBe(201);
    const file = uploadResponse.json<{ id: string }>();

    const message = await sendUserMessage(
      app,
      userA.token,
      task.id,
      'Summarize the attached file',
      [file.id],
    );

    expect(message.contextFileIds).toEqual([file.id]);

    await waitForCondition(() => {
      const chatSendCall = gateway.calls.find((call) => call.method === 'chat.send');
      expect(chatSendCall?.params).toMatchObject({
        sessionKey: expect.stringContaining(task.id),
      });
      expect((chatSendCall?.params as { message?: string }).message).toContain('Summarize the attached file');
      expect((chatSendCall?.params as { message?: string }).message).toContain('brief');
      expect((chatSendCall?.params as { message?: string }).message).toContain('Use this brief as source material.');
    });
  });
});
