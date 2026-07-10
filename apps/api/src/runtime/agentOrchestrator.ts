import { createHash } from 'node:crypto';

import type { MessagePlanStep, MessageStatus, MessageToolCall, Task } from '@xuanzhi/shared/protocol';

import type { AppConfig } from '../config/env.js';
import type { MemoryStore } from '../repositories/memoryStore.js';
import type { StreamHub } from '../realtime/streamHub.js';
import type { FileAssetService } from '../services/fileAssetService.js';
import type { HostRuntimeService } from '../services/hostRuntimeService.js';
import type { SessionService } from '../services/sessionService.js';
import { getOpenClawClient } from '../agents/openclawClient.js';
import { runOpenClawSession } from '../agents/agentRunner.js';
import { SidecarClient, type SidecarWorkspaceFile, type SidecarWorkspaceFileEntry } from './sidecarClient.js';
import type { RuntimeEvent, RuntimeToolEvent } from './runtimeProtocol.js';
import { runtimeEventToToolCall, runtimeToolToPlanStep } from './runtimeProtocol.js';
import { mergeRuntimeTextDelta } from './textMerge.js';

export type AgentRunInput = {
  task: Task;
  content: string;
  parentMessageId?: string;
  isFollowup?: boolean;
};

export type AgentOrchestrator = ReturnType<typeof createAgentOrchestrator>;

type WorkspaceFileImportSignal = {
  path: string;
  name?: string;
  mimeType?: string;
  source: 'file-event' | 'tool' | 'workspace-scan';
};

type WorkspaceScanFingerprint = {
  sizeBytes?: number;
  mtimeMs?: number;
};

const WORKSPACE_SCAN_MTIME_SKEW_MS = 5_000;

const IMPORTABLE_WORKSPACE_FILE_EXTENSIONS = new Set([
  'csv', 'diff', 'doc', 'docx', 'gif', 'html', 'jpeg', 'jpg', 'json', 'jsonl',
  'md', 'pdf', 'png', 'ppt', 'pptx', 'py', 'sql', 'svg', 'ts', 'tsx', 'txt',
  'webp', 'xls', 'xlsx', 'zip',
]);

const INTERNAL_WORKSPACE_FILE_NAMES = new Set([
  'AGENTS.md',
  'BOOTSTRAP.md',
  'HEARTBEAT.md',
  'IDENTITY.md',
  'MEMORY.md',
  'README.md',
  'SOUL.md',
  'TOOLS.md',
  'USER.md',
  'openclaw-workspace-state.json',
  'openclaw.json',
  'xuanzhi-profile.json',
]);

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

  async function shouldRefreshSidecarForFileSpace(agent: NonNullable<ReturnType<typeof resolveAgent>>) {
    if (!config.features.runtimeContainers || !agent.containerName || agent.gatewayAgentId) {
      return false;
    }
    const sidecarUrl = agent.sidecarUrl?.trim() || agent.sidecarInternalUrl?.trim();
    if (!sidecarUrl) {
      return false;
    }
    try {
      const health = await new SidecarClient(sidecarUrl, config.runtime.sidecarRequestTimeoutMs).health(2_000);
      if (!Array.isArray(health.capabilities)) {
        return false;
      }
      const capabilities = new Set(health.capabilities ?? []);
      return !capabilities.has('workspace-files.read') || !capabilities.has('workspace-files.list');
    } catch {
      return true;
    }
  }

  function sidecarAgentIdForTask(task: Task, agent: NonNullable<ReturnType<typeof resolveAgent>>) {
    return agent.gatewayAgentId || agent.id;
  }

  function workspaceFileName(path: string) {
    return path.replace(/\\/g, '/').split('/').filter(Boolean).at(-1) || 'workspace-file';
  }

  function normalizeWorkspaceFilePath(path: string) {
    return path.replace(/\\/g, '/').replace(/^\/workspace\//, '').replace(/^\/+/, '');
  }

  function workspaceFileSummaryPath(path: string) {
    return normalizeWorkspaceFilePath(path).replace(/^\.openclaw\/workspace\//, '');
  }

  function isImportableWorkspacePath(path: string) {
    const normalized = normalizeWorkspaceFilePath(path);
    const name = workspaceFileName(normalized);
    const extension = name.includes('.') ? name.split('.').at(-1)?.toLowerCase() : '';
    return Boolean(
      normalized
      && !normalized.includes('..')
      && !normalized.endsWith('/')
      && !INTERNAL_WORKSPACE_FILE_NAMES.has(name)
      && extension
      && IMPORTABLE_WORKSPACE_FILE_EXTENSIONS.has(extension),
    );
  }

  function extractToolPath(args: unknown) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined;
    const record = args as Record<string, unknown>;
    const candidates = [
      record.path,
      record.filePath,
      record.workspacePath,
      record.outputPath,
      record.filename,
      record.fileName,
      record.name,
    ];
    return candidates.find((candidate): candidate is string => (
      typeof candidate === 'string' && candidate.trim().length > 0
    ))?.trim();
  }

  function isWorkspaceWriteTool(tool: RuntimeToolEvent) {
    const name = tool.name.toLowerCase();
    if (/(^|[_.:\s-])(write|create|save|export)([_.:\s-]|$)/.test(name)) return true;
    const args = tool.arguments && typeof tool.arguments === 'object' && !Array.isArray(tool.arguments)
      ? tool.arguments as Record<string, unknown>
      : undefined;
    if (typeof args?.content === 'string' || args?.content instanceof Uint8Array) return true;
    return /successfully wrote|written|saved|created/i.test(tool.result ?? '');
  }

  function workspaceFilePathFromTool(tool: RuntimeToolEvent) {
    if (tool.status !== 'done' || tool.isError || !isWorkspaceWriteTool(tool)) return undefined;
    const path = extractToolPath(tool.arguments);
    return path && isImportableWorkspacePath(path) ? path : undefined;
  }

  function withRememberedWorkspaceToolPath(tool: RuntimeToolEvent, pathsByToolId: Map<string, string>): RuntimeToolEvent {
    const toolId = tool.id || `tool-${tool.name}`;
    const currentPath = extractToolPath(tool.arguments);
    if (currentPath && isImportableWorkspacePath(currentPath) && isWorkspaceWriteTool(tool)) {
      pathsByToolId.set(toolId, currentPath);
    }
    if (tool.status !== 'done' || currentPath || !pathsByToolId.has(toolId)) {
      return tool;
    }
    return {
      ...tool,
      name: isWorkspaceWriteTool(tool) ? tool.name : 'write',
      arguments: {
        ...(tool.arguments && typeof tool.arguments === 'object' && !Array.isArray(tool.arguments) ? tool.arguments : {}),
        path: pathsByToolId.get(toolId),
      },
    };
  }

  function sidecarWorkspaceFileContent(file: SidecarWorkspaceFile) {
    if (file.contentBase64) {
      return Buffer.from(file.contentBase64, 'base64');
    }
    return file.content ?? '';
  }

  function workspaceFileContentHash(content: Buffer | string) {
    const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    return createHash('sha256').update(buffer).digest('hex');
  }

  function previousWorkspaceFileVersion(task: Task, logicalPath: string) {
    if (!fileService) return undefined;
    const existingFiles = fileService.listFiles(task.userId, { includeAllVersions: true });
    return existingFiles.find((file) => file.summary === `OpenClaw workspace 文件: ${logicalPath}`);
  }

  function workspaceFileAlreadyImported(task: Task, logicalPath: string, content: Buffer | string) {
    if (!fileService) return false;
    const hash = workspaceFileContentHash(content);
    return fileService
      .listFiles(task.userId, { includeAllVersions: true })
      .some((file) => (
        file.summary === `OpenClaw workspace 文件: ${logicalPath}`
        && file.contentHash === hash
      ));
  }

  async function importSidecarWorkspaceFile(input: {
    task: Task;
    messageId: string;
    client: SidecarClient;
    signal: WorkspaceFileImportSignal;
  }) {
    if (!fileService || !isImportableWorkspacePath(input.signal.path)) return;

    try {
      const response = await input.client.readWorkspaceFile(input.signal.path);
      const workspaceFile = response.file;
      const logicalPath = workspaceFileSummaryPath(workspaceFile.logicalPath || input.signal.path);
      if (!isImportableWorkspacePath(logicalPath)) return;

      const fileName = input.signal.name || workspaceFile.name || workspaceFileName(logicalPath);
      const content = sidecarWorkspaceFileContent(workspaceFile);
      if (workspaceFileAlreadyImported(input.task, logicalPath, content)) return;
      const previousVersion = previousWorkspaceFileVersion(input.task, logicalPath);
      const file = fileService.createFileFromArtifact({
        task: input.task,
        messageId: input.messageId,
        parentFileId: previousVersion?.id,
        title: fileName,
        fileName,
        content,
        mimeType: input.signal.mimeType || workspaceFile.mimeType,
        source: 'workspace_imported',
        summary: `OpenClaw workspace 文件: ${logicalPath}`,
      });
      stream.broadcast(input.task.id, { type: 'file.asset.created', data: file });
      publishEvent(input.task, {
        type: 'runtime.file.imported',
        title: file.title,
        status: 'success',
        message: logicalPath,
        payload: {
          fileId: file.id,
          workspacePath: file.workspacePath,
          source: input.signal.source,
        },
      });
    } catch (error) {
      console.warn('[AgentOrchestrator] workspace file import skipped:', error instanceof Error ? error.message : String(error));
    }
  }

  async function importScannedWorkspaceFiles(input: {
    task: Task;
    messageId: string;
    client: SidecarClient;
    scheduledImports: Map<string, WorkspaceFileImportSignal>;
    baseline?: Map<string, WorkspaceScanFingerprint>;
    startedAtMs: number;
  }) {
    if (!fileService) return;
    try {
      const response = await input.client.listWorkspaceFiles({
        root: '.openclaw/workspace',
        maxDepth: 4,
        limit: 200,
      });
      for (const entry of response.files ?? []) {
        const signal = workspaceImportSignalFromEntry(entry);
        if (!signal) continue;
        const dedupeKey = workspaceFileSummaryPath(signal.path);
        if (input.scheduledImports.has(dedupeKey)) continue;
        const baseline = input.baseline?.get(dedupeKey);
        if (baseline) {
          if (!workspaceFileEntryChanged(entry, baseline)) continue;
        } else if (!workspaceFileEntryUpdatedAfter(entry, input.startedAtMs)) {
          continue;
        }
        await importSidecarWorkspaceFile({
          task: input.task,
          messageId: input.messageId,
          client: input.client,
          signal,
        });
      }
    } catch (error) {
      console.warn('[AgentOrchestrator] workspace file scan skipped:', error instanceof Error ? error.message : String(error));
    }
  }

  async function snapshotScannedWorkspaceFiles(client: SidecarClient) {
    try {
      const response = await client.listWorkspaceFiles({
        root: '.openclaw/workspace',
        maxDepth: 4,
        limit: 200,
      });
      const snapshot = new Map<string, WorkspaceScanFingerprint>();
      for (const entry of response.files ?? []) {
        const signal = workspaceImportSignalFromEntry(entry);
        if (!signal) continue;
        snapshot.set(workspaceFileSummaryPath(signal.path), {
          sizeBytes: entry.sizeBytes,
          mtimeMs: entry.mtimeMs,
        });
      }
      return snapshot;
    } catch {
      return undefined;
    }
  }

  function workspaceFileEntryChanged(entry: SidecarWorkspaceFileEntry, baseline: WorkspaceScanFingerprint) {
    return entry.sizeBytes !== baseline.sizeBytes || entry.mtimeMs !== baseline.mtimeMs;
  }

  function workspaceFileEntryUpdatedAfter(entry: SidecarWorkspaceFileEntry, startedAtMs: number) {
    return typeof entry.mtimeMs === 'number' && entry.mtimeMs >= startedAtMs - WORKSPACE_SCAN_MTIME_SKEW_MS;
  }

  function workspaceImportSignalFromEntry(entry: SidecarWorkspaceFileEntry): WorkspaceFileImportSignal | undefined {
    const path = entry.logicalPath || entry.path;
    if (!path || !isImportableWorkspacePath(workspaceFileSummaryPath(path))) {
      return undefined;
    }
    return {
      path,
      name: entry.name || workspaceFileName(path),
      source: 'workspace-scan',
    };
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
    onWorkspaceFile?: (input: WorkspaceFileImportSignal) => void;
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
      assistantContent = mergeRuntimeTextDelta(assistantContent, event.content);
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
      const workspacePath = workspaceFilePathFromTool(event);
      if (workspacePath) {
        input.onWorkspaceFile?.({
          path: workspacePath,
          source: 'tool',
        });
      }
    }

    if (event.type === 'file.created') {
      input.onWorkspaceFile?.({
        path: event.path,
        name: event.name,
        mimeType: event.mimeType,
        source: 'file-event',
      });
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
    const currentAgent = resolveAgent(input.task);
    const needsFileSpaceRefresh = currentAgent
      ? await shouldRefreshSidecarForFileSpace(currentAgent)
      : false;

    if ((!input.needsDedicatedContainer && !needsFileSpaceRefresh) || !hostRuntimeService) {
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

    let needsPrepare = needsFileSpaceRefresh || !currentAgent?.containerName;
    if (currentAgent?.containerName) {
      const status = await hostRuntimeService.inspectAgentContainer(input.agentId).catch(() => ({
        exists: false,
        running: false,
        containerName: currentAgent.containerName ?? '',
      }));
      needsPrepare = needsPrepare || !status.exists;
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
    const workspaceToolPaths = new Map<string, string>();
    const workspaceFileImports = new Map<string, WorkspaceFileImportSignal>();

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
      const workspaceScanStartedAtMs = Date.now();
      const workspaceScanBaseline = await snapshotScannedWorkspaceFiles(client);

      const scheduleWorkspaceFileImport = (signal: WorkspaceFileImportSignal) => {
        const dedupeKey = workspaceFileSummaryPath(signal.path);
        if (!isImportableWorkspacePath(dedupeKey)) {
          return;
        }
        const previous = workspaceFileImports.get(dedupeKey);
        workspaceFileImports.set(dedupeKey, {
          path: signal.path,
          name: signal.name || previous?.name,
          mimeType: signal.mimeType || previous?.mimeType,
          source: signal.source,
        });
      };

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
          const runtimeEvent = event.type === 'tool'
            ? withRememberedWorkspaceToolPath(event, workspaceToolPaths)
            : event;
          const next = applyRuntimeEvent({
            task,
            messageId: assistantMessage.id,
            event: runtimeEvent,
            assistantContent,
            planSteps,
            toolCalls,
            onWorkspaceFile: scheduleWorkspaceFileImport,
          });
          assistantContent = next.assistantContent;
          planSteps = next.planSteps;
          toolCalls = next.toolCalls;
        },
      );

      if (!result.ok) {
        throw new Error('Agent sidecar returned an error');
      }
      await Promise.allSettled([...workspaceFileImports.values()].map((signal) => importSidecarWorkspaceFile({
        task,
        messageId: assistantMessage.id,
        client,
        signal,
      })));
      await importScannedWorkspaceFiles({
        task,
        messageId: assistantMessage.id,
        client,
        scheduledImports: workspaceFileImports,
        baseline: workspaceScanBaseline,
        startedAtMs: workspaceScanStartedAtMs,
      });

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
