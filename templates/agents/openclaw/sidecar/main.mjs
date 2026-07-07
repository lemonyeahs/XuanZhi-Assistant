import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve, sep } from 'node:path';

const host = process.env.SIDECAR_HOST ?? '0.0.0.0';
const port = Number(process.env.SIDECAR_PORT ?? 8787);
const workspace = process.env.WORKSPACE ?? '/workspace';
const gatewayUrl = `ws://${process.env.OPENCLAW_GATEWAY_HOST ?? '127.0.0.1'}:${process.env.OPENCLAW_GATEWAY_PORT ?? '18789'}`;
const gatewayToken = process.env.OPENCLAW_GATEWAY_TOKEN ?? 'xuanzhi-sidecar-dev-token';
const sidecarProtocolVersion = 1;
const sidecarCapabilities = ['chat.stream', 'chat.once', 'status', 'health', 'tool-events', 'file-events', 'agent.initialize', 'sessions.list', 'sessions.messages', 'skills.install', 'skills.status', 'skills.uninstall', 'extensions.register', 'extensions.status', 'model.configure'];
const profileFileNames = ['USER.md', 'AGENTS.md', 'IDENTITY.md', 'SOUL.md', 'MEMORY.md', 'BOOTSTRAP.md'];
const sessionLedgerWriteQueues = new Map();

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function sendStreamEvent(res, event) {
  res.write(`${JSON.stringify(event)}\n`);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  if (chunks.length === 0) {
    return {};
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function workspacePath(name) {
  const normalized = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) {
    throw new Error(`Invalid workspace file name: ${name}`);
  }
  const target = resolve(workspace, normalized);
  const root = resolve(workspace);
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error(`Refusing to write outside workspace: ${name}`);
  }
  return target;
}

async function writeWorkspaceFile(name, content) {
  const target = workspacePath(name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, String(content ?? ''), 'utf8');
}

async function readWorkspaceFile(name) {
  return readFile(workspacePath(name), 'utf8');
}

async function readWorkspaceJson(name, fallback) {
  try {
    return JSON.parse(await readWorkspaceFile(name));
  } catch {
    return fallback;
  }
}

async function readOpenClawConfig() {
  try {
    return JSON.parse(await readWorkspaceFile('config/openclaw.json'));
  } catch {
    return {};
  }
}

async function writeOpenClawConfig(config) {
  await writeWorkspaceFile('config/openclaw.json', JSON.stringify(config, null, 2));
}

function safeModelField(value, field) {
  const text = String(value || '').trim();
  if (!text) {
    throw new Error(`${field} is required`);
  }
  if (text.length > 500) {
    throw new Error(`${field} is too long`);
  }
  return text;
}

async function readModelConfig() {
  const config = await readOpenClawConfig();
  const providers = config?.models?.providers && typeof config.models.providers === 'object'
    ? config.models.providers
    : {};
  const provider = Object.keys(providers)[0] || process.env.MODEL_PROVIDER || 'openai-compatible';
  const providerConfig = providers[provider] || {};
  const model = Array.isArray(providerConfig.models) && providerConfig.models[0]
    ? providerConfig.models[0].id || providerConfig.models[0].name
    : process.env.MODEL_NAME || null;
  return {
    provider,
    baseUrl: providerConfig.baseUrl || process.env.MODEL_BASE_URL || '',
    model,
    apiKeyConfigured: Boolean(providerConfig.apiKey && providerConfig.apiKey !== 'EMPTY'),
  };
}

async function configureModel(body) {
  const provider = safeModelField(body.provider, 'provider');
  const baseUrl = safeModelField(body.baseUrl, 'baseUrl').replace(/\/+$/, '');
  const model = safeModelField(body.model, 'model');
  const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim()
    ? body.apiKey.trim()
    : undefined;
  const current = await readOpenClawConfig();
  const existingProvider = current?.models?.providers?.[provider] || {};
  const nextApiKey = apiKey || existingProvider.apiKey || 'EMPTY';
  const config = {
    ...current,
    gateway: {
      ...(current.gateway || {}),
      auth: {
        ...(current.gateway?.auth || {}),
        mode: 'token',
        token: process.env.OPENCLAW_GATEWAY_TOKEN || current.gateway?.auth?.token || 'xuanzhi-sidecar-dev-token',
      },
    },
    models: {
      ...(current.models || {}),
      mode: 'merge',
      providers: {
        [provider]: {
          ...existingProvider,
          baseUrl,
          apiKey: nextApiKey,
          api: existingProvider.api || 'openai-completions',
          models: [
            {
              ...(Array.isArray(existingProvider.models) && existingProvider.models[0] ? existingProvider.models[0] : {}),
              id: model,
              name: model,
              reasoning: true,
              input: ['text'],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: 204800,
              maxTokens: 32768,
              api: existingProvider.api || 'openai-completions',
            },
          ],
        },
      },
    },
  };
  await writeOpenClawConfig(config);
  return {
    ok: true,
    modelProvider: provider,
    model,
    baseUrl,
    apiKeyConfigured: nextApiKey !== 'EMPTY',
  };
}

function safeSkillSlug(value) {
  const slug = String(value || '').trim();
  if (!/^[a-z0-9][a-z0-9._-]{1,80}$/i.test(slug)) {
    throw new Error(`Invalid skill slug: ${value}`);
  }
  return slug;
}

async function readSkillIndex() {
  try {
    const parsed = JSON.parse(await readWorkspaceFile('config/skills.json'));
    return {
      version: 1,
      installed: Array.isArray(parsed.installed) ? parsed.installed : [],
    };
  } catch {
    return { version: 1, installed: [] };
  }
}

async function writeSkillIndex(index) {
  await writeWorkspaceFile('config/skills.json', JSON.stringify(index, null, 2));
}

async function readExtensionIndex() {
  try {
    const parsed = JSON.parse(await readWorkspaceFile('config/extensions.json'));
    return {
      version: 1,
      extensions: Array.isArray(parsed.extensions) ? parsed.extensions : [],
    };
  } catch {
    return { version: 1, extensions: [] };
  }
}

async function writeExtensionIndex(index) {
  await writeWorkspaceFile('config/extensions.json', JSON.stringify(index, null, 2));
}

function normalizeSkillForIndex(skill) {
  const slug = safeSkillSlug(skill.slug);
  return {
    slug,
    name: String(skill.name || slug),
    version: String(skill.version || '1.0.0'),
    summary: String(skill.summary || ''),
    category: String(skill.category || 'general'),
    enabled: skill.enabled !== false,
    installedAt: skill.installedAt || new Date().toISOString(),
  };
}

function normalizeExtensionForIndex(extension) {
  const slug = safeSkillSlug(extension.slug);
  const kind = String(extension.kind || '').trim();
  if (kind !== 'plugin' && kind !== 'tool') {
    throw new Error(`Invalid extension kind: ${extension.kind}`);
  }
  return {
    slug,
    kind,
    name: String(extension.name || slug),
    version: String(extension.version || '1.0.0'),
    summary: String(extension.summary || ''),
    description: String(extension.description || ''),
    tags: Array.isArray(extension.tags) ? extension.tags.map(String) : [],
    entry: extension.entry ? String(extension.entry) : undefined,
    enabled: extension.enabled !== false,
    registeredAt: extension.registeredAt || new Date().toISOString(),
  };
}

async function registerExtension(body) {
  const extension = normalizeExtensionForIndex(body);
  const index = await readExtensionIndex();
  const extensions = [
    ...index.extensions.filter((item) => !(item.kind === extension.kind && item.slug === extension.slug)),
    extension,
  ].sort((left, right) => `${left.kind}:${left.slug}`.localeCompare(`${right.kind}:${right.slug}`));
  await writeExtensionIndex({ version: 1, extensions });
  return {
    ok: true,
    workspace,
    registered: extension,
    extensions,
    configPath: 'config/extensions.json',
    restartRequired: false,
  };
}

async function installSkill(body) {
  const skill = normalizeSkillForIndex(body);
  const skillMarkdown = String(body.skillMarkdown || body.content || '').trim();
  if (!skillMarkdown) {
    throw new Error('skillMarkdown is required');
  }

  const basePath = `skills/${skill.slug}`;
  await writeWorkspaceFile(`${basePath}/SKILL.md`, skillMarkdown.endsWith('\n') ? skillMarkdown : `${skillMarkdown}\n`);
  await writeWorkspaceFile(`${basePath}/skill.json`, JSON.stringify(skill, null, 2));

  const index = await readSkillIndex();
  const installed = [
    ...index.installed.filter((item) => item.slug !== skill.slug),
    skill,
  ].sort((left, right) => left.slug.localeCompare(right.slug));
  await writeSkillIndex({ version: 1, installed });
  return {
    ok: true,
    workspace,
    installed: skill,
    installedPath: `${basePath}/SKILL.md`,
    restartRequired: false,
  };
}

async function updateSkill(body) {
  const slug = safeSkillSlug(body.slug);
  const index = await readSkillIndex();
  const current = index.installed.find((item) => item.slug === slug);
  if (!current) {
    throw new Error(`Skill is not installed: ${slug}`);
  }
  const next = {
    ...current,
    enabled: typeof body.enabled === 'boolean' ? body.enabled : current.enabled,
    updatedAt: new Date().toISOString(),
  };
  const installed = index.installed.map((item) => (item.slug === slug ? next : item));
  await writeSkillIndex({ version: 1, installed });
  return { ok: true, skill: next };
}

async function uninstallSkill(slugValue) {
  const slug = safeSkillSlug(slugValue);
  const index = await readSkillIndex();
  const current = index.installed.find((item) => item.slug === slug);
  if (!current) {
    throw new Error(`Skill is not installed: ${slug}`);
  }

  const installed = index.installed.filter((item) => item.slug !== slug);
  await writeSkillIndex({ version: 1, installed });
  await rm(workspacePath(`skills/${slug}`), { recursive: true, force: true });

  return {
    ok: true,
    removed: current,
    skills: installed,
    restartRequired: false,
  };
}

async function installedSkillsContext() {
  const index = await readSkillIndex();
  const enabled = index.installed.filter((skill) => skill.enabled !== false);
  if (!enabled.length) return '';
  return [
    '## Installed Skills',
    '',
    'The following reviewed skills are installed in this isolated workspace. Use them when the user request matches their description.',
    '',
    ...enabled.map((skill) => [
      `### ${skill.name} (${skill.slug})`,
      `- Version: ${skill.version}`,
      `- Category: ${skill.category}`,
      `- Summary: ${skill.summary || 'No summary provided.'}`,
      `- Instruction file: /workspace/skills/${skill.slug}/SKILL.md`,
      '',
    ].join('\n')),
  ].join('\n');
}

function profileHash(files) {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(String(file.name));
    hash.update('\0');
    hash.update(String(file.content ?? ''));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function valueOrEmpty(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '未填写';
}

function listOrEmpty(values) {
  return Array.isArray(values) && values.length ? values.join('、') : '未填写';
}

function profileFilesFromConfigure(body) {
  const profile = body?.profile;
  if (!profile || typeof profile !== 'object') {
    return [];
  }
  const identity = profile.identity || {};
  const requirements = profile.requirements || {};
  const agentName = profile.agentName || process.env.XUANZHI_AGENT_ID || 'XuanZhi Agent';
  return [
    {
      name: 'USER.md',
      content: [
        '# USER.md - About Your Human',
        '',
        `- **Name:** ${valueOrEmpty(identity.displayName)}`,
        `- **Role:** ${valueOrEmpty(identity.role)}`,
        `- **Organization:** ${valueOrEmpty(identity.organization)}`,
        `- **Experience:** ${valueOrEmpty(identity.experience)}`,
        `- **Language:** ${requirements.language || 'zh-CN'}`,
        '',
        '## Context',
        '',
        `- **Research fields:** ${listOrEmpty(identity.researchFields)}`,
        `- **Expert domains:** ${listOrEmpty(requirements.expertDomains)}`,
        '',
        '## Preferences',
        '',
        `- **Tone:** ${valueOrEmpty(requirements.tone)}`,
        `- **Depth:** ${valueOrEmpty(requirements.depth)}`,
        `- **Auto mode:** ${requirements.autoMode === false ? '否' : '是'}`,
        '',
      ].join('\n'),
    },
    {
      name: 'AGENTS.md',
      content: [
        '# AGENTS.md - XuanZhi Agent Instructions',
        '',
        `You are ${agentName}, the dedicated XuanZhi assistant for this workspace.`,
        '',
        '## User Profile',
        '',
        `- User name: ${valueOrEmpty(identity.displayName)}`,
        `- User role: ${valueOrEmpty(identity.role)}`,
        `- Organization: ${valueOrEmpty(identity.organization)}`,
        `- Research fields: ${listOrEmpty(identity.researchFields)}`,
        `- Expert domains: ${listOrEmpty(requirements.expertDomains)}`,
        `- Preferred tone: ${valueOrEmpty(requirements.tone)}`,
        `- Preferred depth: ${valueOrEmpty(requirements.depth)}`,
        '',
        '## Behavior',
        '',
        '- Treat this as an isolated user workspace. Do not reuse context from other users.',
        '- Answer in Chinese by default unless the user asks for another language.',
        '- Match the configured depth and tone while staying concise and practical.',
        '',
      ].join('\n'),
    },
    {
      name: 'IDENTITY.md',
      content: [
        '# IDENTITY.md - Who Am I?',
        '',
        `- **Name:** ${agentName}`,
        `- **Role:** ${identity.role || 'XuanZhi workspace assistant'}`,
        `- **Human:** ${valueOrEmpty(identity.displayName)}`,
        `- **Organization:** ${valueOrEmpty(identity.organization)}`,
        '',
      ].join('\n'),
    },
    {
      name: 'SOUL.md',
      content: [
        '# SOUL.md - How You Work',
        '',
        `- Default language: ${requirements.language || 'zh-CN'}.`,
        `- Preferred tone: ${requirements.tone || 'concise'}.`,
        `- Preferred depth: ${requirements.depth || 'standard'}.`,
        '- Keep user workspaces isolated.',
        '',
      ].join('\n'),
    },
    {
      name: 'config/xuanzhi-runtime.json',
      content: JSON.stringify({
        agentId: body.agentId,
        templateId: body.templateId,
        model: body.model,
        configuredAt: new Date().toISOString(),
      }, null, 2),
    },
  ];
}

async function writeWorkspaceFiles(files) {
  const written = [];
  for (const file of files) {
    if (!file || typeof file.name !== 'string') continue;
    await writeWorkspaceFile(file.name, file.content ?? '');
    written.push(file.name);
  }
  return written;
}

async function readWorkspaceFiles(names) {
  const files = [];
  for (const name of names) {
    if (typeof name !== 'string') continue;
    try {
      const content = await readFile(workspacePath(name), 'utf8');
      files.push({ name, content, available: Boolean(content) });
    } catch (error) {
      files.push({
        name,
        content: '',
        available: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return files;
}

async function readInitState() {
  try {
    return JSON.parse(await readWorkspaceFile('.xuanzhi/init-state.json'));
  } catch {
    return null;
  }
}

async function writeInitState(state) {
  await writeWorkspaceFile('.xuanzhi/init-state.json', JSON.stringify(state, null, 2));
}

function splitAgentSessionKey(sessionKey) {
  const match = String(sessionKey || '').match(/^agent:([^:]+):(.+)$/);
  return match ? { agentId: match[1], suffix: match[2] } : null;
}

function translateAgentSessionKey(sessionKey, runtimeAgentId) {
  const parts = splitAgentSessionKey(sessionKey);
  if (!parts) return sessionKey;
  return `agent:${runtimeAgentId}:${parts.suffix}`;
}

function sessionKeySuffix(sessionKey, fallback = 'xuanzhi-sidecar') {
  const parts = splitAgentSessionKey(sessionKey);
  return parts?.suffix || fallback;
}

function isDuplicateSessionLabelError(error) {
  return /label already in use/i.test(String(error?.message || error));
}

async function findGatewaySession(request, sessionKey) {
  const payload = await request('sessions.list', { limit: 100 }).catch(() => null);
  const sessions = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.sessions)
      ? payload.sessions
      : Array.isArray(payload?.items)
        ? payload.items
        : [];
  return sessions.find((session) => session?.key === sessionKey || session?.sessionKey === sessionKey);
}

async function ensureGatewaySession(request, { key, agentId, label, parentSessionKey }) {
  const expectedKey = key === 'main' ? `agent:${agentId}:main` : `agent:${agentId}:${key}`;
  const existing = await findGatewaySession(request, expectedKey);
  if (existing) {
    return { ...existing, key: expectedKey };
  }

  try {
    const created = await request('sessions.create', { key, agentId, label, parentSessionKey });
    return { ...created, key: created?.key || created?.sessionKey || expectedKey };
  } catch (error) {
    if (!isDuplicateSessionLabelError(error)) {
      throw error;
    }
    const afterConflict = await findGatewaySession(request, expectedKey);
    if (afterConflict) {
      return { ...afterConflict, key: expectedKey };
    }
    throw error;
  }
}

async function ensureGatewayRuntimeAgent(request, platformAgentId) {
  const state = await readInitState();
  if (state?.runtimeAgentId) {
    return state.runtimeAgentId;
  }

  const runtimeAgentId = process.env.OPENCLAW_AGENT_ID || 'main';
  const workspaceName = `xuanzhi-${String(process.env.XUANZHI_AGENT_ID || platformAgentId || 'agent')
    .replace(/[^a-zA-Z0-9_.-]+/g, '-')
    .slice(0, 80)}`;

  await writeInitState({
    ...(state || {}),
    initialized: state?.initialized ?? true,
    platformAgentId: state?.platformAgentId || process.env.XUANZHI_AGENT_ID || platformAgentId,
    runtimeAgentId,
    runtimeAgentWorkspace: workspaceName,
    runtimeAgentBoundAt: new Date().toISOString(),
  });
  return runtimeAgentId;
}

async function buildBootstrapContext() {
  const state = await readInitState();
  const files = await readWorkspaceFiles(profileFileNames);
  const availableFiles = files.filter((file) => file.available && file.content.trim());
  if (!state?.initialized || availableFiles.length === 0) {
    return '';
  }

  const fileSections = availableFiles
    .map((file) => `## ${file.name}\n${file.content.trim()}`)
    .join('\n\n');
  const skillsContext = await installedSkillsContext();

  return [
    'You are running inside XuanZhi Assistant. The following files are the initialized, persistent profile for this isolated agent workspace.',
    'Use them as authoritative context for user identity, agent identity, response style, memory, and bootstrap state.',
    'Do not ask the user to introduce themselves when this context already contains their profile. Do not claim initialization is incomplete.',
    '',
    fileSections,
    skillsContext ? `\n${skillsContext}` : '',
    '',
    'Answer the next user message normally, using this initialized profile.',
  ].join('\n');
}

async function withBootstrapContext(message) {
  const context = await buildBootstrapContext();
  if (!context) {
    return message;
  }
  return `${context}\n\n--- USER MESSAGE ---\n${message}`;
}

function isInitializationOk(text) {
  return /INITIALIZATION_OK|初始化完成|initialization\s+complete/i.test(String(text ?? ''));
}

async function initializeAgentRuntime(body) {
  const files = [
    ...profileFilesFromConfigure(body),
    ...(Array.isArray(body.files) ? body.files : []),
  ];
  const uniqueFiles = new Map(files.map((file) => [file.name, file]));
  const profileFiles = [...uniqueFiles.values()];
  const written = await writeWorkspaceFiles(profileFiles);
  const hash = profileHash(profileFiles);
  const platformAgentId = typeof body.agentId === 'string' && body.agentId.trim()
    ? body.agentId.trim()
    : process.env.XUANZHI_AGENT_ID || undefined;
  const agentId = process.env.OPENCLAW_AGENT_ID || 'main';
  const sessionKey = `agent:${agentId}:bootstrap`;
  const platformSessionKey = platformAgentId
    ? `agent:${platformAgentId}:bootstrap`
    : sessionKey;
  const prompt = [
    'You are performing XuanZhi Agent runtime initialization.',
    '',
    'Read the workspace profile files USER.md, AGENTS.md, IDENTITY.md, SOUL.md, MEMORY.md, and BOOTSTRAP.md.',
    'They were generated from the user registration wizard and are authoritative.',
    '',
    'Persist this identity and preference context for later chat sessions.',
    'Do not ask who the user is.',
    'Reply with exactly: INITIALIZATION_OK',
  ].join('\n');

  let runtimeCheck = {
    ok: true,
    output: 'INITIALIZATION_SKIPPED',
    exitCode: 0,
  };

  if (body.runOpenClaw === true) {
    const result = await runOpenClawAgent(prompt, { agentId, sessionKey });
    const output = extractOpenClawText(result.stdout) || result.stderr;
    runtimeCheck = {
      ok: result.code === 0,
      output,
      exitCode: result.code,
      stderr: result.stderr.trim(),
      markerFound: isInitializationOk(output),
    };
  }

  const initialized = Boolean(runtimeCheck.ok);
  const state = {
    initialized,
    agentId: platformAgentId || agentId,
    platformAgentId,
    runtimeAgentId: agentId,
    templateId: body.templateId,
    profileHash: hash,
    writtenFiles: written,
    sessionKey: platformSessionKey,
    runtimeSessionKey: sessionKey,
    initializedAt: initialized ? new Date().toISOString() : null,
    runtimeCheck,
  };
  await writeInitState(state);
  return state;
}

function resolveOpenClawRunOptions(options = {}) {
  const agentId = process.env.OPENCLAW_AGENT_ID || 'main';
  const sessionKey = options.sessionKey
    ? translateAgentSessionKey(options.sessionKey, agentId)
    : process.env.OPENCLAW_SESSION_KEY || `agent:${agentId}:xuanzhi-sidecar`;
  return { agentId, sessionKey };
}

function openGatewayRequestClient() {
  return new Promise((resolve, reject) => {
    if (typeof WebSocket === 'undefined') {
      reject(new Error('Node WebSocket is not available in this sidecar runtime'));
      return;
    }

    const ws = new WebSocket(gatewayUrl);
    const pending = new Map();
    let connected = false;

    const requestId = () => `sidecar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const close = () => {
      try { ws.close(); } catch {}
    };
    const request = (method, params) => new Promise((reqResolve, reqReject) => {
      const id = requestId();
      const timer = setTimeout(() => {
        pending.delete(id);
        reqReject(new Error(`Gateway RPC ${method} timed out`));
      }, 30_000);
      pending.set(id, { resolve: reqResolve, reject: reqReject, timer });
      ws.send(JSON.stringify({ type: 'req', id, method, params }));
    });

    const connect = async () => {
      await request('connect', {
        minProtocol: 3,
        maxProtocol: 4,
        client: {
          id: 'gateway-client',
          version: '1.0.0',
          platform: 'node',
          mode: 'backend',
        },
        role: 'operator',
        scopes: ['operator.read', 'operator.write'],
        caps: [],
        commands: [],
        permissions: {},
        auth: { token: gatewayToken },
        locale: 'zh-CN',
        userAgent: 'xuanzhi-openclaw-sidecar/1.0.0',
      });
    };

    ws.addEventListener('open', () => {
      void connect()
        .then(() => {
          connected = true;
          resolve({ request, close });
        })
        .catch((error) => {
          close();
          reject(error);
        });
    });
    ws.addEventListener('message', (event) => {
      void getFrameText(event).then((text) => {
        if (!text) return;
        let frame;
        try {
          frame = JSON.parse(text);
        } catch {
          return;
        }
        if (frame.type !== 'res') return;
        const item = pending.get(frame.id);
        if (!item) return;
        clearTimeout(item.timer);
        pending.delete(frame.id);
        if (frame.ok) {
          item.resolve(frame.payload);
        } else {
          item.reject(new Error(frame.error?.message || 'Gateway RPC failed'));
        }
      });
    });
    ws.addEventListener('error', () => {
      if (!connected) reject(new Error('Gateway WebSocket connection failed'));
    }, { once: true });
  });
}

async function resolveRuntimeRunOptions(options = {}) {
  const { agentId, sessionKey } = resolveOpenClawRunOptions(options);
  const client = await openGatewayRequestClient();
  try {
    const runtimeAgentId = await ensureGatewayRuntimeAgent(client.request, agentId);
    return {
      agentId: runtimeAgentId,
      sessionKey: translateAgentSessionKey(sessionKey, runtimeAgentId),
    };
  } finally {
    client.close();
  }
}

function spawnOpenClawAgent(message, options = {}) {
  const { agentId, sessionKey } = resolveOpenClawRunOptions(options);
  const args = [
    'agent',
    '--agent',
    agentId,
    '--session-key',
    sessionKey,
    '--message',
    message,
    '--json',
  ];
  return spawn('openclaw', args, {
    env: {
      ...process.env,
      OPENCLAW_STATE_DIR: process.env.OPENCLAW_STATE_DIR ?? `${workspace}/.openclaw`,
      OPENCLAW_CONFIG_PATH: process.env.OPENCLAW_CONFIG_PATH ?? `${workspace}/config/openclaw.json`,
    },
    cwd: workspace,
  });
}

function runOpenClawAgent(message, options = {}) {
  return new Promise((resolve) => {
    const child = spawnOpenClawAgent(message, options);
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

async function runOpenClawAgentForPlatform(message, options = {}) {
  const runtimeOptions = await resolveRuntimeRunOptions(options).catch(() => resolveOpenClawRunOptions(options));
  return runOpenClawAgent(message, runtimeOptions);
}

function extractOpenClawText(stdout) {
  const raw = stdout.trim();
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    const payloadText = parsed?.result?.payloads
      ?.map((payload) => payload?.text)
      .filter((text) => typeof text === 'string' && text.trim())
      .join('\n')
      .trim();
    if (payloadText) return payloadText;
    if (typeof parsed?.result?.finalAssistantVisibleText === 'string') {
      return parsed.result.finalAssistantVisibleText.trim();
    }
    if (typeof parsed?.finalAssistantVisibleText === 'string') {
      return parsed.finalAssistantVisibleText.trim();
    }
  } catch {
    return raw;
  }
  return raw;
}

function runtimeAgentId() {
  return process.env.OPENCLAW_AGENT_ID || 'main';
}

function sessionsRoot() {
  return `/.openclaw/agents/${runtimeAgentId()}/sessions`.replace(/^\/+/, '');
}

function platformSessionsRoot() {
  return '.xuanzhi/sessions';
}

function sessionLedgerFile(sessionKey) {
  const hash = createHash('sha256').update(String(sessionKey || 'default')).digest('hex').slice(0, 32);
  return `${platformSessionsRoot()}/${hash}.json`;
}

function newMessageId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function isoFromOpenClawTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

function sessionTitleFromEntry(key, entry = {}) {
  const title = entry.title || entry.name || entry.label;
  if (typeof title === 'string' && title.trim()) return title.trim().slice(0, 80);
  const suffix = String(key || '').split(':').at(-1);
  return suffix === 'main' ? '主对话' : `历史会话 ${suffix || ''}`.trim();
}

function publicSessionFromEntry(key, entry = {}) {
  const updatedAt = entry.updatedAt ?? entry.lastInteractionAt ?? entry.sessionStartedAt ?? Date.now();
  const createdAt = entry.sessionStartedAt ?? entry.startedAt ?? updatedAt;
  return {
    sessionId: entry.sessionId || key,
    sessionKey: entry.key || key,
    runtimeSessionKey: entry.key || key,
    title: sessionTitleFromEntry(key, entry),
    status: entry.status || 'completed',
    parentSessionKey: entry.parentSessionKey,
    totalTokens: entry.totalTokens,
    estimatedCostUsd: entry.estimatedCostUsd,
    runtimeMs: entry.runtimeMs,
    modelProvider: entry.modelProvider,
    model: entry.model,
    createdAt: isoFromOpenClawTime(createdAt),
    updatedAt: isoFromOpenClawTime(updatedAt),
  };
}

async function readSessionIndex() {
  const index = await readWorkspaceJson(`${sessionsRoot()}/sessions.json`, {});
  if (!index || typeof index !== 'object') return {};
  return index;
}

async function readPlatformSessionLedger(sessionKey) {
  const ledger = await readWorkspaceJson(sessionLedgerFile(sessionKey), null);
  if (!ledger || typeof ledger !== 'object' || !Array.isArray(ledger.messages)) return null;
  return ledger;
}

async function writePlatformSessionLedger(ledger) {
  await writeWorkspaceFile(sessionLedgerFile(ledger.sessionKey), JSON.stringify({
    version: 1,
    ...ledger,
    updatedAt: new Date().toISOString(),
  }, null, 2));
}

async function upsertPlatformSessionMessage(sessionKey, message) {
  const previous = sessionLedgerWriteQueues.get(sessionKey) || Promise.resolve();
  const nextWrite = previous.catch(() => undefined).then(async () => {
    const now = new Date().toISOString();
    const current = await readPlatformSessionLedger(sessionKey);
    const ledger = current || {
      version: 1,
      sessionKey,
      title: '',
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    const existing = ledger.messages.find((item) => item.id === message.id);
    const nextMessage = {
      visibility: 'public',
      status: 'completed',
      createdAt: existing?.createdAt || now,
      ...existing,
      ...message,
      updatedAt: now,
    };
    const messages = ledger.messages.some((item) => item.id === nextMessage.id)
      ? ledger.messages.map((item) => (item.id === nextMessage.id ? nextMessage : item))
      : [...ledger.messages, nextMessage];
    const firstUser = messages.find((item) => item.role === 'user' && item.content?.trim());
    await writePlatformSessionLedger({
      ...ledger,
      title: ledger.title || firstUser?.content?.trim().slice(0, 80) || nextMessage.content?.trim().slice(0, 80) || '历史会话',
      messages,
    });
    return nextMessage;
  }).finally(() => {
    if (sessionLedgerWriteQueues.get(sessionKey) === nextWrite) {
      sessionLedgerWriteQueues.delete(sessionKey);
    }
  });
  sessionLedgerWriteQueues.set(sessionKey, nextWrite);
  return nextWrite;
}

async function listPlatformSessionLedgers() {
  const files = await readdir(workspacePath(platformSessionsRoot())).catch(() => []);
  const ledgers = await Promise.all(
    files
      .filter((file) => file.endsWith('.json'))
      .map((file) => readWorkspaceJson(`${platformSessionsRoot()}/${file}`, null).catch(() => null)),
  );
  return ledgers.filter((ledger) => ledger && typeof ledger === 'object' && Array.isArray(ledger.messages));
}

function publicSessionFromLedger(ledger) {
  const visible = ledger.messages.filter((message) => message.visibility !== 'internal');
  const firstUser = visible.find((message) => message.role === 'user');
  const lastMessage = visible.at(-1);
  return {
    sessionId: ledger.sessionKey,
    sessionKey: ledger.sessionKey,
    runtimeSessionKey: ledger.runtimeSessionKey || ledger.sessionKey,
    title: ledger.title || firstUser?.content?.slice(0, 80) || '历史会话',
    status: lastMessage?.status === 'streaming' ? 'running' : 'completed',
    createdAt: ledger.createdAt || firstUser?.createdAt || new Date().toISOString(),
    updatedAt: ledger.updatedAt || lastMessage?.updatedAt || lastMessage?.createdAt || new Date().toISOString(),
  };
}

function extractMessageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((item) => item && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function visibleUserMessage(text) {
  const marker = '--- USER MESSAGE ---';
  const index = text.lastIndexOf(marker);
  if (index < 0) return text.trim();
  return text.slice(index + marker.length).trim();
}

function normalizeSessionRole(role) {
  return role === 'user' || role === 'assistant' ? role : 'system';
}

function isInternalSessionRole(role) {
  return role && role !== 'user' && role !== 'assistant';
}

function isInternalSessionText(text) {
  const value = String(text || '').trim();
  if (!value) return true;
  if (/^(context\.compiled|trace\.metadata|session\.(?:started|updated|ended)|tool_use|tool_result|function_call|function_result)\b/i.test(value)) {
    return true;
  }
  if (/^\{.*"(?:tool_use|tool_result|tool_call|function_call|function_result|toolName|toolCallId|function_name|context\.compiled|trace\.metadata)"/i.test(value)) {
    return true;
  }
  return false;
}

function parseSessionJsonl(text) {
  const messages = [];
  let assistantTurn = null;
  let lastUserId;

  const flushAssistant = () => {
    if (!assistantTurn) return;
    if (assistantTurn.content.trim() || assistantTurn.toolCalls?.length) {
      messages.push({ ...assistantTurn, content: assistantTurn.content.trim() });
    }
    assistantTurn = null;
  };

  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let raw;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    if (raw.type && raw.type !== 'message') continue;
    const role = raw.message?.role ?? raw.role;
    const content = raw.message?.content ?? raw.content;
    const createdAt = isoFromOpenClawTime(raw.timestamp);

    if (role === 'user') {
      flushAssistant();
      const textContent = visibleUserMessage(extractMessageText(content));
      if (!textContent) continue;
      const id = raw.id || `session-user-${index}`;
      messages.push({
        id,
        role: 'user',
        content: textContent,
        parentMessageId: raw.parentId,
        createdAt,
      });
      lastUserId = id;
      continue;
    }

    if (role === 'assistant') {
      const textContent = extractMessageText(content);
      const toolCalls = Array.isArray(content)
        ? content
            .filter((item) => item?.type === 'toolCall' && typeof item.id === 'string')
            .map((item) => ({
              id: item.id,
              name: item.name || 'tool',
              arguments: item.arguments,
              status: 'done',
            }))
        : [];
      if (!textContent && toolCalls.length === 0) continue;
      if (!assistantTurn) {
        assistantTurn = {
          id: raw.id || `session-assistant-${index}`,
          role: 'assistant',
          content: '',
          parentMessageId: raw.parentId ?? lastUserId,
          createdAt,
          toolCalls: [],
        };
      }
      if (textContent) {
        assistantTurn.content = [assistantTurn.content, textContent].filter(Boolean).join('\n\n');
      }
      if (toolCalls.length) {
        assistantTurn.toolCalls = [...(assistantTurn.toolCalls ?? []), ...toolCalls];
      }
      continue;
    }

    if (role) {
      if (isInternalSessionRole(role)) {
        continue;
      }
      const textContent = extractMessageText(content);
      if (!textContent || isInternalSessionText(textContent)) continue;
      flushAssistant();
      messages.push({
        id: raw.id || `session-message-${index}`,
        role: normalizeSessionRole(role),
        content: textContent,
        parentMessageId: raw.parentId,
        createdAt,
      });
    }
  }

  flushAssistant();
  return messages;
}

async function listSessions() {
  const platformLedgers = await listPlatformSessionLedgers();
  const platformSessions = platformLedgers.map(publicSessionFromLedger);

  const index = await readSessionIndex();
  const indexed = Object.entries(index)
    .filter(([, entry]) => entry && typeof entry === 'object')
    .map(([key, entry]) => publicSessionFromEntry(key, entry));

  if (indexed.length > 0 || platformSessions.length > 0) {
    const byKey = new Map(indexed.map((session) => [session.sessionKey, session]));
    platformSessions.forEach((session) => byKey.set(session.sessionKey, session));
    return [...byKey.values()].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  const root = sessionsRoot();
  const files = await readdir(workspacePath(root)).catch(() => []);
  return files
    .filter((file) => file.endsWith('.jsonl') && !file.endsWith('.trajectory.jsonl'))
    .map((file) => {
      const sessionId = file.replace(/\.jsonl$/, '');
      return publicSessionFromEntry(sessionId, { sessionId, key: sessionId });
    })
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

async function readSessionMessagesByKey(sessionKeyOrId) {
  const key = String(sessionKeyOrId || '').trim();
  if (!key) throw new Error('session key is required');
  const platformLedger = await readPlatformSessionLedger(key);
  if (platformLedger) {
    return platformLedger.messages
      .filter((message) => message.visibility !== 'internal')
      .map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content || '',
        parentMessageId: message.parentMessageId,
        status: message.status,
        toolCalls: message.toolCalls,
        createdAt: message.createdAt,
      }));
  }

  const index = await readSessionIndex();
  const direct = index[key];
  const entry = direct || Object.values(index).find((item) => (
    item?.key === key || item?.sessionId === key
  ));
  const sessionId = entry?.sessionId || key;
  const text = await readWorkspaceFile(`${sessionsRoot()}/${sessionId}.jsonl`).catch(() => '');
  return text ? parseSessionJsonl(text) : [];
}

function parseOpenClawChunk(chunkText) {
  const text = chunkText.toString('utf8');
  const trimmed = text.trim();
  if (!trimmed) {
    return { raw: text, text: '' };
  }
  try {
    return {
      raw: text,
      text: extractOpenClawText(trimmed),
    };
  } catch {
    return { raw: text, text };
  }
}

function normalizeChatBody(body) {
  const message = typeof body.message === 'string'
    ? body.message
    : Array.isArray(body.messages)
      ? body.messages.map((item) => item?.content).filter(Boolean).join('\n')
      : '';
  const requestedAgentId = typeof body.agentId === 'string' && body.agentId.trim()
    ? body.agentId.trim()
    : undefined;
  const agentId = requestedAgentId;
  const requestedSessionKey = typeof body.sessionKey === 'string' && body.sessionKey.trim()
    ? body.sessionKey.trim()
    : undefined;
  const sessionKey = requestedSessionKey?.startsWith('agent:')
    ? requestedSessionKey
    : undefined;
  const userMessageId = typeof body.userMessageId === 'string' && body.userMessageId.trim()
    ? body.userMessageId.trim()
    : undefined;
  const assistantMessageId = typeof body.assistantMessageId === 'string' && body.assistantMessageId.trim()
    ? body.assistantMessageId.trim()
    : undefined;
  const parentMessageId = typeof body.parentMessageId === 'string' && body.parentMessageId.trim()
    ? body.parentMessageId.trim()
    : undefined;
  return { message, agentId, sessionKey, userMessageId, assistantMessageId, parentMessageId };
}

function assertPlatformAgentAllowed(agentId) {
  const expected = process.env.XUANZHI_AGENT_ID;
  if (!expected || !agentId || agentId === expected) {
    return;
  }
  throw new Error(`Agent ${agentId} is not owned by this container`);
}

function getFrameText(event) {
  const data = event?.data;
  if (typeof data === 'string') return Promise.resolve(data);
  if (data instanceof ArrayBuffer) return Promise.resolve(Buffer.from(data).toString('utf8'));
  if (ArrayBuffer.isView(data)) return Promise.resolve(Buffer.from(data.buffer).toString('utf8'));
  if (data && typeof data.text === 'function') return data.text();
  return Promise.resolve('');
}

function extractGatewayText(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const candidates = [
    payload.text,
    payload.content,
    payload.message,
    payload.delta,
    payload.finalAssistantVisibleText,
    payload.result?.finalAssistantVisibleText,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
  }
  if (payload.message && typeof payload.message === 'object') {
    return extractGatewayText(payload.message);
  }
  if (Array.isArray(payload.result?.payloads)) {
    return payload.result.payloads
      .map((item) => item?.text)
      .filter((item) => typeof item === 'string' && item.trim())
      .join('\n');
  }
  return '';
}

function mergeGatewayText(current, next) {
  if (!next) return current || '';
  if (!current) return next;
  if (next.startsWith(current)) return next;
  if (current.endsWith(next) || current.includes(next)) return current;

  const maxOverlap = Math.min(current.length, next.length);
  for (let size = maxOverlap; size > 0; size -= 1) {
    if (current.slice(-size) === next.slice(0, size)) {
      return `${current}${next.slice(size)}`;
    }
  }

  for (let size = maxOverlap; size >= 24; size -= 1) {
    if (current.slice(-size).trim() === next.slice(0, size).trim()) {
      return `${current}${next.slice(size)}`;
    }
  }

  return `${current}${next}`;
}

function humanizeGatewayError(message) {
  if (/timeout|aborted|abort|request was aborted/i.test(String(message || ''))) {
    return 'Agent 响应超时或被模型服务中断。请重试，或把任务拆成更短的问题。';
  }
  return String(message || 'Agent 运行失败');
}

function isDifferentSessionEvent(payload, sessionKey) {
  if (!payload || typeof payload !== 'object') return false;
  const keys = [
    payload.sessionKey,
    payload.session,
    payload.sessionId,
    payload.message?.sessionKey,
    payload.data?.sessionKey,
  ].filter((value) => typeof value === 'string');
  return keys.length > 0 && !keys.includes(sessionKey);
}

function parseToolLabel(data, fallback = 'OpenClaw activity') {
  if (!data || typeof data !== 'object') return fallback;
  return String(
    data.label
    ?? data.title
    ?? data.name
    ?? data.toolName
    ?? data.type
    ?? data.action
    ?? fallback,
  );
}

function normalizeGatewayAgentEvent(payload) {
  const stream = payload?.stream;
  const data = payload?.data || payload || {};
  if (stream === 'assistant') {
    const text = extractGatewayText(data);
    return text ? { type: 'delta', content: text } : undefined;
  }

  const toolStreams = new Set([
    'tool_call', 'tool_use', 'item', 'exec', 'process',
    'task', 'read', 'write', 'search', 'browse', 'agent',
  ]);
  if (toolStreams.has(stream)) {
    return {
      type: 'tool',
      id: data.id || data.toolCallId || data.callId,
      name: parseToolLabel(data, String(stream)),
      status: 'running',
      arguments: data.arguments || data.args || data.input,
      raw: payload,
    };
  }

  const resultStreams = new Set(['tool_result', 'command_output', 'output', 'result']);
  if (resultStreams.has(stream)) {
    return {
      type: 'tool',
      id: data.id || data.toolCallId || data.callId,
      name: parseToolLabel(data, String(stream)),
      status: data.isError || data.error ? 'error' : 'done',
      result: typeof data.result === 'string'
        ? data.result
        : typeof data.output === 'string'
          ? data.output
          : typeof data.text === 'string'
            ? data.text
            : undefined,
      isError: Boolean(data.isError || data.error),
      raw: payload,
    };
  }

  const path = typeof data.path === 'string'
    ? data.path
    : typeof data.filePath === 'string'
      ? data.filePath
      : typeof data.workspacePath === 'string'
        ? data.workspacePath
        : '';
  if ((stream === 'file' || stream === 'file_created' || stream === 'artifact') && path) {
    return {
      type: 'file.created',
      path,
      name: data.name || path.split('/').filter(Boolean).at(-1),
      mimeType: data.mimeType,
      sizeBytes: data.sizeBytes,
      raw: payload,
    };
  }

  return {
    type: 'status',
    status: 'running',
    text: parseToolLabel(data, String(stream || 'OpenClaw activity')),
    raw: payload,
  };
}

async function runGatewayChatStream(message, options, res) {
  if (typeof WebSocket === 'undefined') {
    throw new Error('Node WebSocket is not available in this sidecar runtime');
  }

  assertPlatformAgentAllowed(options?.agentId);
  const platformAgentId = options?.agentId || process.env.XUANZHI_AGENT_ID;
  const { agentId, sessionKey: requestedSessionKey } = resolveOpenClawRunOptions(options);
  const requestId = () => `sidecar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const ws = new WebSocket(gatewayUrl);
  const pending = new Map();
  let lastChallenge = null;
  let accumulatedText = '';
  let finalReceived = false;
  let closed = false;
  let activeSessionKey = requestedSessionKey;
  const platformAssistantMessageId = options?.assistantMessageId || newMessageId('assistant');
  let platformParentMessageId = options?.parentMessageId || options?.userMessageId;

  const persistAssistant = (content, status = 'streaming') => {
    if (!activeSessionKey) return;
    void upsertPlatformSessionMessage(activeSessionKey, {
      id: platformAssistantMessageId,
      role: 'assistant',
      content,
      parentMessageId: platformParentMessageId,
      status,
    });
  };

  const close = () => {
    if (closed) return;
    closed = true;
    try { ws.close(); } catch {}
  };

  const request = (method, params) => new Promise((resolve, reject) => {
    const id = requestId();
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Gateway RPC ${method} timed out`));
    }, 30_000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ type: 'req', id, method, params }));
  });

  ws.addEventListener('message', (event) => {
    void getFrameText(event).then((text) => {
      if (!text) return;
      let frame;
      try {
        frame = JSON.parse(text);
      } catch {
        return;
      }

      if (frame.type === 'res') {
        const item = pending.get(frame.id);
        if (!item) return;
        clearTimeout(item.timer);
        pending.delete(frame.id);
        if (frame.ok) {
          item.resolve(frame.payload);
        } else {
          item.reject(new Error(frame.error?.message || 'Gateway RPC failed'));
        }
        return;
      }

      if (frame.type !== 'event') return;
      if (frame.event === 'connect.challenge') {
        lastChallenge = frame.payload || null;
        return;
      }

      const payload = frame.payload || {};
      if (isDifferentSessionEvent(payload, activeSessionKey)) return;

      if (frame.event === 'chat') {
        if (payload.state === 'delta') {
          const text = extractGatewayText(payload);
          if (text) {
            accumulatedText = mergeGatewayText(accumulatedText, text);
            persistAssistant(accumulatedText, 'streaming');
            sendStreamEvent(res, { type: 'delta', content: accumulatedText });
          }
          return;
        }
        if (payload.state === 'final') {
          const text = extractGatewayText(payload);
          if (text) accumulatedText = text;
          finalReceived = true;
          persistAssistant(accumulatedText, 'completed');
          sendStreamEvent(res, {
            type: 'final',
            ok: true,
            runtimeType: 'openclaw',
            content: accumulatedText,
            output: accumulatedText,
            exitCode: 0,
          });
          res.end();
          close();
          return;
        }
        if (payload.state === 'error' || payload.state === 'aborted') {
          finalReceived = true;
          if (accumulatedText.trim()) {
            persistAssistant(accumulatedText.trim(), 'completed');
            sendStreamEvent(res, {
              type: 'final',
              ok: true,
              runtimeType: 'openclaw',
              content: `${accumulatedText.trim()}\n\n（本轮响应被模型或运行时中断，已保留上方已生成内容。你可以继续追问或让 Agent 继续完成。）`,
              output: accumulatedText,
              exitCode: 0,
            });
          } else {
            sendStreamEvent(res, {
              type: 'error',
              ok: false,
              error: humanizeGatewayError(payload.errorMessage || `Gateway chat ${payload.state}`),
              content: accumulatedText,
            });
          }
          res.end();
          close();
        }
        return;
      }

      if (frame.event === 'agent') {
        const event = normalizeGatewayAgentEvent(payload);
        if (!event) return;
        if (event.type === 'delta') {
          accumulatedText = mergeGatewayText(accumulatedText, event.content);
          persistAssistant(accumulatedText, 'streaming');
          sendStreamEvent(res, { ...event, content: accumulatedText });
          return;
        }
        sendStreamEvent(res, event);
      }
    });
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gateway WebSocket connection timeout')), 10_000);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('Gateway WebSocket connection failed'));
    }, { once: true });
  });

  await new Promise((resolve) => setTimeout(resolve, 250));
  await request('connect', {
    minProtocol: 3,
    maxProtocol: 4,
    client: {
      id: 'gateway-client',
      version: '1.0.0',
      platform: 'node',
      mode: 'backend',
    },
    role: 'operator',
    scopes: ['operator.read', 'operator.write'],
    caps: [],
    commands: [],
    permissions: {},
    auth: { token: gatewayToken },
    locale: 'zh-CN',
    userAgent: 'xuanzhi-openclaw-sidecar/1.0.0',
  });

  const runtimeAgentId = await ensureGatewayRuntimeAgent(request, platformAgentId);
  const runtimeSessionKey = translateAgentSessionKey(requestedSessionKey, runtimeAgentId);
  activeSessionKey = runtimeSessionKey || `agent:${runtimeAgentId}:xuanzhi-sidecar`;

  const mainSession = await ensureGatewaySession(request, {
    key: 'main',
    agentId: runtimeAgentId,
    label: 'Xuanzhi sidecar main session',
  });
  const taskSession = await ensureGatewaySession(request, {
    key: sessionKeySuffix(activeSessionKey),
    agentId: runtimeAgentId,
    label: 'Xuanzhi sidecar chat',
    parentSessionKey: mainSession?.key,
  });
  const resolvedSessionKey = taskSession?.key || activeSessionKey;
  activeSessionKey = resolvedSessionKey;
  const platformUserMessageId = options?.userMessageId || newMessageId('user');
  platformParentMessageId = platformParentMessageId || platformUserMessageId;
  await upsertPlatformSessionMessage(activeSessionKey, {
    id: platformUserMessageId,
    role: 'user',
    content: visibleUserMessage(message),
    status: 'completed',
  });
  await upsertPlatformSessionMessage(activeSessionKey, {
    id: platformAssistantMessageId,
    role: 'assistant',
    content: '',
    parentMessageId: platformParentMessageId,
    status: 'streaming',
  });

  sendStreamEvent(res, {
    type: 'status',
    status: 'running',
    text: 'OpenClaw Gateway event stream connected',
    runtimeType: 'openclaw',
  });

  await request('chat.send', {
    sessionKey: resolvedSessionKey,
    idempotencyKey: `sidecar-${Date.now()}`,
    message,
  });

  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!finalReceived) {
        if (accumulatedText.trim()) {
          persistAssistant(accumulatedText.trim(), 'completed');
          sendStreamEvent(res, {
            type: 'final',
            ok: true,
            runtimeType: 'openclaw',
            content: `${accumulatedText.trim()}\n\n（本轮响应超时，已保留上方已生成内容。你可以继续追问或让 Agent 继续完成。）`,
            output: accumulatedText,
            exitCode: 0,
          });
        } else {
          persistAssistant('', 'failed');
          sendStreamEvent(res, {
            type: 'error',
            ok: false,
            runtimeType: 'openclaw',
            error: 'Agent 响应超时，没有收到模型输出。请重试，或把任务拆成更短的问题。',
            content: '',
          });
        }
        res.end();
      }
      close();
      resolve();
    }, Number(process.env.SIDECAR_GATEWAY_STREAM_TIMEOUT_MS ?? 300_000));
    ws.addEventListener('close', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

async function handle(req, res) {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      runtimeType: 'openclaw',
      sidecarProtocolVersion,
      capabilities: sidecarCapabilities,
      workspace,
      gatewayUrl,
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/agent/status') {
    let manifest = null;
    const modelConfig = await readModelConfig();
    try {
      manifest = JSON.parse(await readFile('/app/agent.json', 'utf8'));
    } catch {
      manifest = null;
    }
    sendJson(res, 200, {
      ok: true,
      runtimeType: 'openclaw',
      sidecarProtocolVersion,
      capabilities: sidecarCapabilities,
      gatewayUrl,
      modelProvider: modelConfig.provider,
      model: modelConfig.model,
      modelConfig,
      manifest,
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/agent/sessions') {
    try {
      sendJson(res, 200, {
        ok: true,
        workspace,
        sessions: await listSessions(),
      });
    } catch (error) {
      sendJson(res, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/agent/sessions/') && url.pathname.endsWith('/messages')) {
    try {
      const encoded = url.pathname.slice('/agent/sessions/'.length, -'/messages'.length);
      const sessionKey = decodeURIComponent(encoded);
      sendJson(res, 200, {
        ok: true,
        workspace,
        sessionKey,
        messages: await readSessionMessagesByKey(sessionKey),
      });
    } catch (error) {
      sendJson(res, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/model') {
    try {
      const body = await readJson(req);
      const result = await configureModel(body);
      sendJson(res, 200, result);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/profile-files') {
    const body = await readJson(req);
    const files = Array.isArray(body.files) ? body.files : [];
    const written = await writeWorkspaceFiles(files);

    sendJson(res, 200, {
      ok: true,
      workspace,
      written,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/profile-files/read') {
    const body = await readJson(req);
    const names = Array.isArray(body.names) ? body.names : [];
    const files = await readWorkspaceFiles(names);

    sendJson(res, 200, {
      ok: true,
      workspace,
      files,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/configure') {
    const body = await readJson(req);
    const files = [
      ...profileFilesFromConfigure(body),
      ...(Array.isArray(body.files) ? body.files : []),
    ];
    const uniqueFiles = new Map(files.map((file) => [file.name, file]));
    const written = await writeWorkspaceFiles([...uniqueFiles.values()]);

    sendJson(res, 200, {
      ok: true,
      workspace,
      written,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/initialize') {
    const body = await readJson(req);
    const state = await initializeAgentRuntime(body);

    sendJson(res, state.initialized ? 200 : 502, {
      ok: state.initialized,
      workspace,
      ...state,
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/agent/skills') {
    const index = await readSkillIndex();
    sendJson(res, 200, {
      ok: true,
      workspace,
      skills: index.installed,
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/agent/extensions') {
    const index = await readExtensionIndex();
    sendJson(res, 200, {
      ok: true,
      workspace,
      extensions: index.extensions,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/extensions/register') {
    try {
      const body = await readJson(req);
      const result = await registerExtension(body);
      sendJson(res, 201, result);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/skills/install') {
    try {
      const body = await readJson(req);
      const result = await installSkill(body);
      sendJson(res, 201, result);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'PATCH' && url.pathname.startsWith('/agent/skills/')) {
    try {
      const body = await readJson(req);
      const slug = decodeURIComponent(url.pathname.replace('/agent/skills/', ''));
      const result = await updateSkill({ ...body, slug });
      sendJson(res, 200, result);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/agent/skills/')) {
    try {
      const slug = decodeURIComponent(url.pathname.replace('/agent/skills/', ''));
      const result = await uninstallSkill(slug);
      sendJson(res, 200, result);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/chat') {
    const body = await readJson(req);
    const { message, agentId, sessionKey, userMessageId, assistantMessageId, parentMessageId } = normalizeChatBody(body);

    if (!message.trim()) {
      sendJson(res, 400, { ok: false, error: 'message is required' });
      return;
    }

    try {
      assertPlatformAgentAllowed(agentId);
    } catch (error) {
      sendJson(res, 403, { ok: false, error: error instanceof Error ? error.message : String(error) });
      return;
    }
    const bootstrappedMessage = await withBootstrapContext(message);
    const result = await runOpenClawAgentForPlatform(bootstrappedMessage, { agentId, sessionKey });
    const oneShotSessionKey = sessionKey || `agent:${agentId || runtimeAgentId()}:xuanzhi-sidecar`;
    const oneShotUserMessageId = userMessageId || newMessageId('user');
    const oneShotAssistantMessageId = assistantMessageId || newMessageId('assistant');
    const oneShotContent = extractOpenClawText(result.stdout);
    await upsertPlatformSessionMessage(oneShotSessionKey, {
      id: oneShotUserMessageId,
      role: 'user',
      content: visibleUserMessage(message),
      status: 'completed',
    });
    await upsertPlatformSessionMessage(oneShotSessionKey, {
      id: oneShotAssistantMessageId,
      role: 'assistant',
      content: oneShotContent,
      parentMessageId: parentMessageId || oneShotUserMessageId,
      status: result.code === 0 ? 'completed' : 'failed',
    });
    sendJson(res, result.code === 0 ? 200 : 502, {
      ok: result.code === 0,
      runtimeType: 'openclaw',
      content: oneShotContent,
      output: oneShotContent,
      rawOutput: result.stdout.trim(),
      stderr: result.stderr.trim(),
      exitCode: result.code,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/chat/stream') {
    const body = await readJson(req);
    const { message, agentId, sessionKey, userMessageId, assistantMessageId, parentMessageId } = normalizeChatBody(body);

    if (!message.trim()) {
      sendJson(res, 400, { ok: false, error: 'message is required' });
      return;
    }

    try {
      assertPlatformAgentAllowed(agentId);
    } catch (error) {
      sendJson(res, 403, { ok: false, error: error instanceof Error ? error.message : String(error) });
      return;
    }

    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });

    try {
      const bootstrappedMessage = await withBootstrapContext(message);
      await runGatewayChatStream(bootstrappedMessage, { agentId, sessionKey, userMessageId, assistantMessageId, parentMessageId }, res);
      return;
    } catch (error) {
      sendStreamEvent(res, {
        type: 'status',
        status: 'running',
        text: `Gateway stream unavailable, falling back to CLI: ${error instanceof Error ? error.message : String(error)}`,
      });
    }

    const bootstrappedMessage = await withBootstrapContext(message);
    const runtimeOptions = await resolveRuntimeRunOptions({ agentId, sessionKey }).catch(() => resolveOpenClawRunOptions({ agentId, sessionKey }));
    const fallbackSessionKey = runtimeOptions.sessionKey || sessionKey || `agent:${runtimeOptions.agentId || runtimeAgentId()}:xuanzhi-sidecar`;
    const fallbackUserMessageId = userMessageId || newMessageId('user');
    const fallbackAssistantMessageId = assistantMessageId || newMessageId('assistant');
    const fallbackParentMessageId = parentMessageId || fallbackUserMessageId;
    await upsertPlatformSessionMessage(fallbackSessionKey, {
      id: fallbackUserMessageId,
      role: 'user',
      content: visibleUserMessage(message),
      status: 'completed',
    });
    await upsertPlatformSessionMessage(fallbackSessionKey, {
      id: fallbackAssistantMessageId,
      role: 'assistant',
      content: '',
      parentMessageId: fallbackParentMessageId,
      status: 'streaming',
    });
    const child = spawnOpenClawAgent(bootstrappedMessage, runtimeOptions);
    let stdout = '';
    let stderr = '';
    let lastText = '';
    let closed = false;

    const stopChild = () => {
      if (!closed && child.exitCode === null) {
        child.kill('SIGTERM');
      }
    };

    res.on('close', stopChild);

    sendStreamEvent(res, {
      type: 'status',
      status: 'running',
      text: 'OpenClaw agent started',
      runtimeType: 'openclaw',
    });

    child.stdout.on('data', (chunk) => {
      const raw = chunk.toString('utf8');
      stdout += raw;
      const parsed = parseOpenClawChunk(raw);
      if (parsed.text && parsed.text !== lastText) {
        lastText = parsed.text;
        void upsertPlatformSessionMessage(fallbackSessionKey, {
          id: fallbackAssistantMessageId,
          role: 'assistant',
          content: parsed.text,
          parentMessageId: fallbackParentMessageId,
          status: 'streaming',
        });
        sendStreamEvent(res, {
          type: 'delta',
          content: parsed.text,
          raw,
        });
      } else {
        sendStreamEvent(res, {
          type: 'raw',
          raw,
        });
      }
    });

    child.stderr.on('data', (chunk) => {
      const raw = chunk.toString('utf8');
      stderr += raw;
      if (raw.trim()) {
        sendStreamEvent(res, {
          type: 'status',
          status: 'running',
          text: raw.trim().slice(0, 500),
        });
      }
    });

    child.on('close', (code) => {
      closed = true;
      res.off('close', stopChild);
      const content = extractOpenClawText(stdout);
      void upsertPlatformSessionMessage(fallbackSessionKey, {
        id: fallbackAssistantMessageId,
        role: 'assistant',
        content,
        parentMessageId: fallbackParentMessageId,
        status: code === 0 ? 'completed' : 'failed',
      });
      sendStreamEvent(res, {
        type: code === 0 ? 'final' : 'error',
        ok: code === 0,
        runtimeType: 'openclaw',
        content,
        output: content,
        rawOutput: stdout.trim(),
        stderr: stderr.trim(),
        exitCode: code,
      });
      res.end();
    });

    child.on('error', (error) => {
      closed = true;
      res.off('close', stopChild);
      sendStreamEvent(res, {
        type: 'error',
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
      res.end();
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'not found' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    sendJson(res, 500, {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  });
});

server.listen(port, host, () => {
  console.log(`Xuanzhi OpenClaw sidecar listening on http://${host}:${port}`);
});
