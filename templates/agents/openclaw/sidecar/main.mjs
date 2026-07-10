import http from 'node:http';
import { spawn } from 'node:child_process';
import { chmod, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, sep } from 'node:path';

const host = process.env.SIDECAR_HOST ?? '0.0.0.0';
const port = Number(process.env.SIDECAR_PORT ?? 8787);
const workspace = process.env.WORKSPACE ?? '/workspace';
const gatewayUrl = `ws://${process.env.OPENCLAW_GATEWAY_HOST ?? '127.0.0.1'}:${process.env.OPENCLAW_GATEWAY_PORT ?? '18789'}`;
const gatewayToken = process.env.OPENCLAW_GATEWAY_TOKEN ?? 'xuanzhi-sidecar-dev-token';
const capabilityRoot = process.env.XUANZHI_CAPABILITY_ROOT ?? '/app/capabilities';
const sidecarProtocolVersion = 1;
const sidecarCapabilities = ['chat.stream', 'chat.once', 'status', 'health', 'tool-events', 'file-events', 'workspace-files.read', 'workspace-files.list', 'agent.initialize', 'sessions.list', 'sessions.messages', 'skills.install', 'skills.status', 'skills.uninstall', 'extensions.register', 'extensions.unregister', 'extensions.status', 'extensions.invoke', 'bundles.install', 'bundles.uninstall', 'bundles.status', 'capability-center.catalog', 'capability-center.install', 'model.configure'];
const profileFileNames = ['USER.md', 'AGENTS.md', 'IDENTITY.md', 'SOUL.md', 'MEMORY.md', 'BOOTSTRAP.md'];
const sessionLedgerWriteQueues = new Map();
const systemSkillSlugs = new Set(['capability-center']);
const maxWorkspaceFileReadBytes = 25 * 1024 * 1024;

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

function workspaceFileReadCandidates(name) {
  const raw = String(name || '').replace(/\\/g, '/').trim();
  if (!raw || raw.includes('..')) {
    throw new Error(`Invalid workspace file name: ${name}`);
  }

  const root = resolve(workspace);
  let relative = raw;
  if (raw === root || raw === '/workspace') {
    throw new Error(`Invalid workspace file name: ${name}`);
  }
  if (raw.startsWith(`${root}/`)) {
    relative = raw.slice(root.length).replace(/^\/+/, '');
  } else if (raw.startsWith('/workspace/')) {
    relative = raw.slice('/workspace/'.length);
  } else if (raw.startsWith('/')) {
    throw new Error(`Refusing to read outside workspace: ${name}`);
  }

  const relatives = [relative.replace(/^\/+/, '')];
  if (!relatives[0].startsWith('.openclaw/workspace/')) {
    relatives.push(`.openclaw/workspace/${relatives[0]}`);
  }

  const seen = new Set();
  return relatives
    .filter(Boolean)
    .filter((candidate) => !candidate.includes('..'))
    .filter((candidate) => {
      if (seen.has(candidate)) return false;
      seen.add(candidate);
      return true;
    })
    .map((logicalPath) => ({
      logicalPath,
      target: workspacePath(logicalPath),
    }));
}

async function readWorkspaceAsset(name) {
  let lastError;
  for (const candidate of workspaceFileReadCandidates(name)) {
    try {
      const info = await stat(candidate.target);
      if (!info.isFile()) {
        throw new Error(`Workspace path is not a file: ${candidate.logicalPath}`);
      }
      if (info.size > maxWorkspaceFileReadBytes) {
        throw new Error(`Workspace file is too large: ${candidate.logicalPath}`);
      }
      const content = await readFile(candidate.target);
      return {
        path: name,
        logicalPath: candidate.logicalPath,
        name: candidate.logicalPath.split('/').filter(Boolean).at(-1) || candidate.logicalPath,
        contentBase64: content.toString('base64'),
        encoding: 'base64',
        sizeBytes: info.size,
        mtimeMs: info.mtimeMs,
      };
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw error;
      }
      lastError = error;
    }
  }
  throw lastError || new Error(`Workspace file not found: ${name}`);
}

async function listWorkspaceAssets(input = {}) {
  const root = typeof input.root === 'string' && input.root.trim()
    ? input.root.trim()
    : '.openclaw/workspace';
  const maxDepth = Math.max(0, Math.min(Number(input.maxDepth ?? 4), 8));
  const limit = Math.max(1, Math.min(Number(input.limit ?? 200), 1000));
  const files = [];
  const stack = [{ logicalPath: normalizeWorkspaceListRoot(root), depth: 0 }];

  while (stack.length && files.length < limit) {
    const current = stack.pop();
    if (!current) break;
    let entries;
    try {
      entries = await readdir(workspacePath(current.logicalPath), { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (files.length >= limit) break;
      if (entry.name.startsWith('.')) continue;
      const logicalPath = `${current.logicalPath.replace(/\/+$/, '')}/${entry.name}`;
      if (entry.isDirectory()) {
        if (current.depth < maxDepth) {
          stack.push({ logicalPath, depth: current.depth + 1 });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const info = await stat(workspacePath(logicalPath));
      if (info.size <= 0 || info.size > maxWorkspaceFileReadBytes) continue;
      files.push({
        path: logicalPath,
        logicalPath,
        name: entry.name,
        sizeBytes: info.size,
        mtimeMs: info.mtimeMs,
      });
    }
  }

  return files.sort((left, right) => right.mtimeMs - left.mtimeMs);
}

function normalizeWorkspaceListRoot(root) {
  const candidates = workspaceFileReadCandidates(root);
  const preferred = candidates.find((candidate) => candidate.logicalPath === '.openclaw/workspace')
    || candidates.find((candidate) => candidate.logicalPath.startsWith('.openclaw/workspace/'))
    || candidates[0];
  return preferred.logicalPath.replace(/\/+$/, '');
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

async function pathExists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function activeSkillDir(slug) {
  return workspacePath(`skills/${slug}`);
}

function disabledSkillDir(slug) {
  return workspacePath(`.xuanzhi/disabled-skills/${slug}`);
}

async function moveDirectory(source, target) {
  if (!(await pathExists(source))) {
    return false;
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(dirname(target), { recursive: true });
  await rename(source, target);
  return true;
}

async function chmodTree(path, modes) {
  try {
    const info = await stat(path);
    if (info.isDirectory()) {
      await chmod(path, modes.dir);
      const entries = await readdir(path);
      await Promise.all(entries.map((entry) => chmodTree(join(path, entry), modes)));
      await chmod(path, modes.dir);
      return;
    }
    await chmod(path, modes.file);
  } catch {
    // Permission repair is best-effort. Missing paths are handled by the caller's state reconciliation.
  }
}

async function ensureSkillActive(slug) {
  const activeDir = activeSkillDir(slug);
  await moveDirectory(disabledSkillDir(slug), activeDir);
  await chmodTree(activeDir, { dir: 0o2775, file: 0o664 });
}

async function ensureSkillInactive(slug) {
  if (systemSkillSlugs.has(slug)) {
    return false;
  }
  const target = disabledSkillDir(slug);
  const moved = await moveDirectory(activeSkillDir(slug), target);
  if (moved) {
    await chmodTree(target, { dir: 0o700, file: 0o600 });
  }
  return moved;
}

async function removeSkillFiles(slug) {
  await Promise.all([
    rm(activeSkillDir(slug), { recursive: true, force: true }),
    rm(disabledSkillDir(slug), { recursive: true, force: true }),
  ]);
}

async function reconcileSkillFiles(index) {
  const installed = Array.isArray(index?.installed) ? index.installed : [];
  for (const skill of installed) {
    let slug;
    try {
      slug = safeSkillSlug(skill?.slug);
    } catch {
      continue;
    }
    if (skill.enabled === false) {
      await ensureSkillInactive(slug);
    } else {
      await ensureSkillActive(slug);
    }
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

function normalizeSlug(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function readFileIfExists(path) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

async function readJsonIfExists(path) {
  const text = await readFileIfExists(path);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function firstHeading(markdown) {
  return String(markdown || '').match(/^#\s+(.+)$/m)?.[1]?.trim();
}

function firstParagraph(markdown) {
  return String(markdown || '')
    .replace(/^---[\s\S]*?\n---/, '')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .find((block) => block && !block.startsWith('#'))
    ?.replace(/\s+/g, ' ')
    .slice(0, 260);
}

function isPlainRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function publicExtensionFields(json) {
  return {
    inputSchema: isPlainRecord(json.inputSchema) ? json.inputSchema : undefined,
    outputSchema: isPlainRecord(json.outputSchema) ? json.outputSchema : undefined,
    permissions: Array.isArray(json.permissions) ? json.permissions : undefined,
    confirmation: isPlainRecord(json.confirmation) ? json.confirmation : undefined,
    runtime: isPlainRecord(json.runtime) ? json.runtime : undefined,
  };
}

function publicBundleFields(json) {
  const dependencies = isPlainRecord(json.dependencies) ? json.dependencies : {};
  return {
    useWhen: Array.isArray(json.useWhen) ? json.useWhen.map(String).filter(Boolean) : [],
    dependencies: {
      skills: Array.isArray(dependencies.skills) ? dependencies.skills.map(String).filter(Boolean) : Array.isArray(json.skillSlugs) ? json.skillSlugs.map(String).filter(Boolean) : [],
      tools: Array.isArray(dependencies.tools) ? dependencies.tools.map(String).filter(Boolean) : Array.isArray(json.tools) ? json.tools.map(String).filter(Boolean) : [],
      plugins: Array.isArray(dependencies.plugins) ? dependencies.plugins.map(String).filter(Boolean) : Array.isArray(json.plugins) ? json.plugins.map(String).filter(Boolean) : [],
    },
    workflow: Array.isArray(json.workflow) ? json.workflow.map(String).filter(Boolean) : [],
    outputs: Array.isArray(json.outputs) ? json.outputs.map(String).filter(Boolean) : [],
    installMode: 'template',
  };
}

function publicSkillFields(json) {
  return {
    allowedRoles: Array.isArray(json.allowedRoles) ? json.allowedRoles.map(String).filter(Boolean) : undefined,
  };
}

async function scanCapabilityFolder(kind, folderName, manifestName) {
  const root = resolve(capabilityRoot, folderName);
  let entries = [];
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }

  const items = [];
  for (const entry of entries.filter((item) => item.isDirectory())) {
    const folderSlug = normalizeSlug(entry.name);
    const dir = join(root, entry.name);
    const manifest = await readJsonIfExists(join(dir, manifestName));
    const fallback = await readJsonIfExists(join(dir, 'capability.json'));
    const json = Object.keys(manifest).length ? manifest : fallback;
    const readme = await readFileIfExists(join(dir, 'README.md'));
    const markdown = kind === 'skill' ? await readFileIfExists(join(dir, 'SKILL.md')) : readme;
    if (!Object.keys(json).length && !markdown && !readme) continue;

    const slug = normalizeSlug(json.slug || json.id || folderSlug);
    if (!slug) continue;
    const description = json.description || json.descrbtion || firstParagraph(markdown || readme) || '';
    items.push({
      slug,
      kind,
      name: json.displayName || json.title || json.name || firstHeading(markdown || readme) || entry.name,
      version: json.version || '1.0.0',
      summary: json.summary || description,
      description,
      category: json.category || 'general',
      riskLevel: json.riskLevel || 'medium',
      tags: Array.isArray(json.tags) ? json.tags : [],
      entry: json.entry,
      sourcePath: dir,
      ...(kind === 'skill' ? publicSkillFields(json) : kind === 'bundle' ? publicBundleFields(json) : publicExtensionFields(json)),
    });
  }
  return items;
}

async function listCapabilityCenter(query = '') {
  const [skills, tools, plugins, bundles] = await Promise.all([
    scanCapabilityFolder('skill', 'skills', 'skill.json'),
    scanCapabilityFolder('tool', 'tools', 'tool.json'),
    scanCapabilityFolder('plugin', 'plugins', 'plugin.json'),
    scanCapabilityFolder('bundle', 'bundles', 'bundle.json'),
  ]);
  const normalized = String(query || '').trim().toLowerCase();
  const items = [...skills, ...tools, ...plugins, ...bundles]
    .sort((left, right) => `${left.kind}:${left.name}`.localeCompare(`${right.kind}:${right.name}`, 'zh-Hans-CN'));
  if (!normalized) return items.map(stripCapabilityInstallPayload);
  return items
    .filter((item) => [
      item.kind,
      item.slug,
      item.name,
      item.summary,
      item.description,
      item.entry || '',
      ...(item.useWhen || []),
      ...(item.dependencies?.skills || []),
      ...(item.dependencies?.tools || []),
      ...(item.dependencies?.plugins || []),
      ...(item.tags || []),
    ].join('\n').toLowerCase().includes(normalized))
    .map(stripCapabilityInstallPayload);
}

function publicCapabilityPreview(item) {
  const { skillMarkdown: _skillMarkdown, sourcePath: _sourcePath, ...publicItem } = item;
  return publicItem;
}

const stripCapabilityInstallPayload = publicCapabilityPreview;

async function readCapabilitySkillMarkdown(item) {
  const sourcePath = String(item?.sourcePath || '').trim();
  const root = resolve(capabilityRoot, 'skills');
  const skillDir = resolve(sourcePath);
  if (!sourcePath || (skillDir !== root && !skillDir.startsWith(`${root}${sep}`))) {
    throw new Error(`Invalid skill source path: ${item?.slug || ''}`);
  }
  const markdown = await readFileIfExists(join(skillDir, 'SKILL.md'));
  if (!markdown.trim()) {
    throw new Error(`Skill has no SKILL.md content: ${item.slug}`);
  }
  return markdown;
}

async function getCapabilityCenterItem(kind, slug) {
  const normalizedKind = String(kind || '').trim();
  const normalizedSlug = normalizeSlug(slug);
  const items = await Promise.all([
    scanCapabilityFolder('skill', 'skills', 'skill.json'),
    scanCapabilityFolder('tool', 'tools', 'tool.json'),
    scanCapabilityFolder('plugin', 'plugins', 'plugin.json'),
    scanCapabilityFolder('bundle', 'bundles', 'bundle.json'),
  ]).then((groups) => groups.flat());
  return items.find((item) => item.kind === normalizedKind && item.slug === normalizedSlug);
}

async function installCapabilityCenterItem(body) {
  const kind = String(body.kind || '').trim();
  const slug = safeSkillSlug(body.slug);
  const item = await getCapabilityCenterItem(kind, slug);
  if (!item) {
    throw new Error(`Capability not found: ${kind}:${slug}`);
  }
  if (kind === 'skill') {
    const skillMarkdown = await readCapabilitySkillMarkdown(item);
    return {
      ok: true,
      kind,
      installed: await installSkill({
        slug: item.slug,
        name: item.name,
        version: item.version,
        category: item.category,
        summary: item.summary,
        skillMarkdown,
      }),
    };
  }
  if (kind === 'tool' || kind === 'plugin') {
    return {
      ok: true,
      kind,
      registered: await registerExtension(item),
    };
  }
  if (kind === 'bundle') {
    return {
      ok: true,
      kind,
      installed: await installBundle(item),
    };
  }
  throw new Error(`Invalid capability kind: ${kind}`);
}

async function ensureSystemSkillsInstalled() {
  const required = [
    { kind: 'skill', slug: 'capability-center' },
  ];
  const installed = [];
  const index = await readSkillIndex();
  for (const item of required) {
    if (index.installed.some((skill) => skill.slug === item.slug && skill.enabled !== false)) {
      continue;
    }
    try {
      const result = await installCapabilityCenterItem(item);
      installed.push(result.installed?.installed?.slug || item.slug);
    } catch {
      // Keep startup resilient; the bootstrap context still exposes the sidecar catalog endpoints.
    }
  }
  return installed;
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

async function readBundleIndex() {
  try {
    const parsed = JSON.parse(await readWorkspaceFile('config/bundles.json'));
    return {
      version: 1,
      bundles: Array.isArray(parsed.bundles) ? parsed.bundles : [],
    };
  } catch {
    return { version: 1, bundles: [] };
  }
}

async function writeBundleIndex(index) {
  await writeWorkspaceFile('config/bundles.json', JSON.stringify(index, null, 2));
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
  const copyRecord = (value) => (
    value && typeof value === 'object' && !Array.isArray(value) ? value : undefined
  );
  const permissions = Array.isArray(extension.permissions)
    ? extension.permissions
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        scope: String(item.scope || '').trim(),
        reason: String(item.reason || '').trim(),
        required: typeof item.required === 'boolean' ? item.required : undefined,
      }))
      .filter((item) => item.scope && item.reason)
    : undefined;
  const confirmation = copyRecord(extension.confirmation);
  const runtime = copyRecord(extension.runtime);

  return {
    slug,
    kind,
    name: String(extension.name || slug),
    version: String(extension.version || '1.0.0'),
    summary: String(extension.summary || ''),
    description: String(extension.description || ''),
    tags: Array.isArray(extension.tags) ? extension.tags.map(String) : [],
    entry: extension.entry ? String(extension.entry) : undefined,
    inputSchema: copyRecord(extension.inputSchema),
    outputSchema: copyRecord(extension.outputSchema),
    permissions: permissions?.length ? permissions : undefined,
    confirmation: confirmation
      ? {
        required: confirmation.required === true,
        reason: confirmation.reason ? String(confirmation.reason) : undefined,
        riskLevel: ['low', 'medium', 'high'].includes(confirmation.riskLevel) ? confirmation.riskLevel : undefined,
        actions: Array.isArray(confirmation.actions) ? confirmation.actions.map(String).filter(Boolean) : undefined,
      }
      : undefined,
    runtime: runtime
      ? {
        executor: runtime.executor ? String(runtime.executor) : undefined,
        implemented: typeof runtime.implemented === 'boolean' ? runtime.implemented : undefined,
        entrypoint: runtime.entrypoint ? String(runtime.entrypoint) : undefined,
      }
      : undefined,
    enabled: extension.enabled !== false,
    registeredAt: extension.registeredAt || new Date().toISOString(),
  };
}

function normalizeBundleForIndex(bundle) {
  const slug = safeSkillSlug(bundle.slug);
  const dependencies = isPlainRecord(bundle.dependencies) ? bundle.dependencies : {};
  return {
    slug,
    name: String(bundle.name || slug),
    version: String(bundle.version || '1.0.0'),
    summary: String(bundle.summary || ''),
    description: String(bundle.description || ''),
    category: String(bundle.category || 'workflow'),
    tags: Array.isArray(bundle.tags) ? bundle.tags.map(String) : [],
    useWhen: Array.isArray(bundle.useWhen) ? bundle.useWhen.map(String).filter(Boolean) : [],
    dependencies: {
      skills: Array.isArray(dependencies.skills) ? dependencies.skills.map(String).filter(Boolean) : [],
      tools: Array.isArray(dependencies.tools) ? dependencies.tools.map(String).filter(Boolean) : [],
      plugins: Array.isArray(dependencies.plugins) ? dependencies.plugins.map(String).filter(Boolean) : [],
    },
    workflow: Array.isArray(bundle.workflow) ? bundle.workflow.map(String).filter(Boolean) : [],
    outputs: Array.isArray(bundle.outputs) ? bundle.outputs.map(String).filter(Boolean) : [],
    installMode: 'template',
    enabled: bundle.enabled !== false,
    installedAt: bundle.installedAt || new Date().toISOString(),
  };
}

function bundleSkillMarkdown(bundle) {
  const dependencies = bundle.dependencies || { skills: [], tools: [], plugins: [] };
  return [
    `# ${bundle.name}`,
    '',
    bundle.summary || bundle.description || '能力包模板。',
    '',
    '## 使用时机',
    '',
    ...(bundle.useWhen?.length ? bundle.useWhen.map((item) => `- ${item}`) : ['- 当用户任务与本能力包描述匹配时使用。']),
    '',
    '## 依赖能力',
    '',
    `- 技能：${dependencies.skills?.length ? dependencies.skills.join(', ') : '无'}`,
    `- 工具：${dependencies.tools?.length ? dependencies.tools.join(', ') : '无'}`,
    `- 插件：${dependencies.plugins?.length ? dependencies.plugins.join(', ') : '无'}`,
    '',
    '## 工作流',
    '',
    ...(bundle.workflow?.length ? bundle.workflow.map((item, index) => `${index + 1}. ${item}`) : ['1. 先检查当前已安装技能与已注册扩展。', '2. 只调用 runtime.implemented=true 的工具或插件。', '3. 缺失能力时先向用户说明并建议安装。']),
    '',
    '## 输出要求',
    '',
    ...(bundle.outputs?.length ? bundle.outputs.map((item) => `- ${item}`) : ['- 说明使用了哪些技能、工具或插件。', '- 区分事实、推断、风险和待确认事项。']),
    '',
    '## 边界',
    '',
    '- 能力包是任务模板，不是子 Agent。',
    '- 能力包安装会通过能力中心安装接口一次性同步并启用声明依赖；缺失或停用的依赖会被重新安装到当前 Agent 的活动能力集合，无法同步时能力包安装应失败并向用户说明原因。',
    '- 工具和插件被注册后不代表可以绕过执行边界；真实调用前仍必须以 Registered Tools and Plugins 中的 runtime.implemented、permissions 和 confirmation 为准。',
    '- 涉及发送、写入、同步、外部网络或敏感信息时，必须先让用户确认。',
    '',
  ].join('\n');
}

function dependencyRecord(kind, slug, status, item, reason) {
  const confirmation = item?.confirmation && typeof item.confirmation === 'object' ? item.confirmation : undefined;
  const riskLevel = confirmation?.riskLevel || item?.riskLevel;
  return {
    kind,
    slug,
    status,
    ...(item?.name ? { name: item.name } : {}),
    ...(riskLevel ? { riskLevel } : {}),
    ...(Array.isArray(item?.permissions) && item.permissions.length ? { permissions: item.permissions } : {}),
    ...(reason ? { reason } : {}),
  };
}

function dependencyFailureMessage(items) {
  return items
    .map((item) => {
      const label = `${item.kind}:${item.slug}`;
      return item.message ? `${label} (${item.message})` : label;
    })
    .join(', ');
}

async function syncBundleDependencies(bundle) {
  const dependencies = bundle.dependencies || { skills: [], tools: [], plugins: [] };
  const installedSkills = [];
  const registeredExtensions = [];
  const skipped = [];
  const missing = [];
  const failed = [];

  const skillIndex = await readSkillIndex();
  const installedSkillsBySlug = new Map(skillIndex.installed.map((skill) => [skill.slug, skill]));
  for (const rawSlug of dependencies.skills || []) {
    let slug;
    try {
      slug = safeSkillSlug(rawSlug);
    } catch (error) {
      failed.push({
        kind: 'skill',
        slug: String(rawSlug || ''),
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    const installedSkill = installedSkillsBySlug.get(slug);
    const activeSkillFile = join(activeSkillDir(slug), 'SKILL.md');
    if (installedSkill && installedSkill.enabled !== false && await pathExists(activeSkillFile)) {
      skipped.push(dependencyRecord('skill', slug, 'already-installed'));
      continue;
    }
    try {
      const result = await installCapabilityCenterItem({ kind: 'skill', slug });
      const installedSkillResult = result.installed?.installed;
      if (installedSkillResult) {
        installedSkillsBySlug.set(slug, installedSkillResult);
        installedSkills.push(installedSkillResult);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/Capability not found/i.test(message)) {
        missing.push(dependencyRecord('skill', slug, 'missing', undefined, 'Skill is not present in the capability catalog'));
        continue;
      }
      failed.push({
        kind: 'skill',
        slug,
        status: 'failed',
        message,
      });
    }
  }

  const extensionIndex = await readExtensionIndex();
  const registeredByKey = new Map(extensionIndex.extensions.map((extension) => [`${extension.kind}:${extension.slug}`, extension]));
  for (const kind of ['tool', 'plugin']) {
    const slugs = kind === 'tool' ? dependencies.tools || [] : dependencies.plugins || [];
    for (const rawSlug of slugs) {
      let slug;
      try {
        slug = safeSkillSlug(rawSlug);
      } catch (error) {
        failed.push({
          kind,
          slug: String(rawSlug || ''),
          status: 'failed',
          message: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      const key = `${kind}:${slug}`;
      const registeredExtension = registeredByKey.get(key);
      if (registeredExtension && registeredExtension.enabled !== false) {
        skipped.push(dependencyRecord(kind, slug, 'already-registered'));
        continue;
      }
      try {
        const result = await installCapabilityCenterItem({ kind, slug });
        const registered = result.registered?.registered;
        if (registered) {
          registeredByKey.set(key, registered);
          registeredExtensions.push(registered);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/Capability not found/i.test(message)) {
          missing.push(dependencyRecord(kind, slug, 'missing', undefined, `${kind} is not present in the capability catalog`));
          continue;
        }
        failed.push({
          kind,
          slug,
          status: 'failed',
          message,
        });
      }
    }
  }

  const finalSkillIndex = await readSkillIndex();
  await reconcileSkillFiles(finalSkillIndex);
  const finalExtensionIndex = await readExtensionIndex();

  if (missing.length || failed.length) {
    const parts = [
      missing.length ? `missing: ${dependencyFailureMessage(missing)}` : '',
      failed.length ? `failed: ${dependencyFailureMessage(failed)}` : '',
    ].filter(Boolean);
    throw new Error(`Capability bundle dependency sync failed (${parts.join('; ')})`);
  }

  return {
    installedSkills,
    registeredExtensions,
    skills: finalSkillIndex.installed,
    extensions: finalExtensionIndex.extensions,
    skipped,
    missing,
    failed,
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

async function unregisterExtension(kindValue, slugValue) {
  const kind = String(kindValue || '').trim();
  if (kind !== 'plugin' && kind !== 'tool') {
    throw new Error(`Invalid extension kind: ${kindValue}`);
  }
  const slug = safeSkillSlug(slugValue);
  const index = await readExtensionIndex();
  const current = index.extensions.find((item) => item.kind === kind && item.slug === slug);
  if (!current) {
    throw new Error(`Extension is not registered: ${kind}:${slug}`);
  }

  const extensions = index.extensions.filter((item) => !(item.kind === kind && item.slug === slug));
  await writeExtensionIndex({ version: 1, extensions });
  return {
    ok: true,
    workspace,
    removed: current,
    extensions,
    configPath: 'config/extensions.json',
    restartRequired: false,
  };
}

async function installBundle(body) {
  const source = body?.dependencies
    ? body
    : body?.slug
      ? await getCapabilityCenterItem('bundle', body.slug)
      : body;
  if (!source) {
    throw new Error(`Capability bundle not found: ${body?.slug || ''}`);
  }
  const bundle = normalizeBundleForIndex(source);
  const index = await readBundleIndex();
  const bundles = [
    ...index.bundles.filter((item) => item.slug !== bundle.slug),
    bundle,
  ].sort((left, right) => left.slug.localeCompare(right.slug));
  await writeBundleIndex({ version: 1, bundles });

  const installedTemplateSkill = await installSkill({
    slug: `bundle-${bundle.slug}`,
    name: `${bundle.name}模板`,
    version: bundle.version,
    category: 'bundle',
    summary: bundle.summary,
    skillMarkdown: bundleSkillMarkdown(bundle),
  });
  const sync = await syncBundleDependencies(bundle);

  return {
    ok: true,
    workspace,
    installed: bundle,
    bundles,
    installedSkill: installedTemplateSkill.installed,
    installedTemplateSkill: installedTemplateSkill.installed,
    ...sync,
    configPath: 'config/bundles.json',
    restartRequired: false,
  };
}

async function uninstallBundle(slugValue) {
  const slug = safeSkillSlug(slugValue);
  const index = await readBundleIndex();
  const current = index.bundles.find((item) => item.slug === slug);
  if (!current) {
    throw new Error(`Bundle is not installed: ${slug}`);
  }

  const bundles = index.bundles.filter((item) => item.slug !== slug);
  await writeBundleIndex({ version: 1, bundles });

  let removedSkill;
  const templateSlug = `bundle-${slug}`;
  try {
    const result = await uninstallSkill(templateSlug);
    removedSkill = result.removed;
  } catch {
    await removeSkillFiles(templateSlug);
  }

  return {
    ok: true,
    workspace,
    removed: current,
    removedSkill,
    bundles,
    configPath: 'config/bundles.json',
    restartRequired: false,
  };
}

function parseDelimitedTable(text, delimiter) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (quoted) {
      if (char === '"' && next === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') {
      cell += char;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((item) => item.some((value) => String(value).trim()));
}

function inferColumnType(values) {
  const nonEmpty = values.filter((value) => String(value ?? '').trim() !== '');
  if (!nonEmpty.length) return 'empty';
  const numeric = nonEmpty.filter((value) => Number.isFinite(Number(String(value).trim())));
  if (numeric.length === nonEmpty.length) return 'number';
  const dates = nonEmpty.filter((value) => !Number.isNaN(Date.parse(String(value).trim())));
  if (dates.length === nonEmpty.length) return 'date';
  if (new Set(nonEmpty.map((value) => String(value).trim().toLowerCase())).size <= Math.max(12, Math.ceil(nonEmpty.length * 0.2))) {
    return 'category';
  }
  return 'text';
}

async function runTableProfiler(input = {}) {
  const relativePath = input.path || input.filePath;
  if (!relativePath || typeof relativePath !== 'string') {
    throw new Error('table-profiler requires input.path pointing to a workspace CSV or TSV file');
  }
  const target = workspacePath(relativePath);
  const content = await readFile(target, 'utf8');
  const delimiter = relativePath.toLowerCase().endsWith('.tsv') ? '\t' : ',';
  const rows = parseDelimitedTable(content, delimiter);
  if (!rows.length) {
    return { ok: true, rows: 0, columns: [], quality: { empty: true }, summary: '表格为空。' };
  }
  const headers = rows[0].map((header, index) => String(header || `column_${index + 1}`).trim() || `column_${index + 1}`);
  const dataRows = rows.slice(1);
  const columns = headers.map((name, index) => {
    const values = dataRows.map((row) => row[index] ?? '');
    const missing = values.filter((value) => String(value).trim() === '').length;
    const unique = new Set(values.map((value) => String(value).trim())).size;
    const type = inferColumnType(values);
    return {
      name,
      type,
      missing,
      missingRate: dataRows.length ? Number((missing / dataRows.length).toFixed(4)) : 0,
      unique,
      sample: values.filter((value) => String(value).trim()).slice(0, 5),
    };
  });
  const duplicateRows = dataRows.length - new Set(dataRows.map((row) => JSON.stringify(row))).size;
  const quality = {
    rowCount: dataRows.length,
    columnCount: headers.length,
    duplicateRows,
    columnsWithMissing: columns.filter((column) => column.missing > 0).length,
  };
  return {
    ok: true,
    columns,
    quality,
    summary: `表格包含 ${quality.rowCount} 行、${quality.columnCount} 列；${quality.columnsWithMissing} 列存在缺失值；重复行 ${duplicateRows} 行。`,
  };
}

async function invokeExtension(body) {
  const kind = String(body.kind || '').trim();
  const slug = safeSkillSlug(body.slug);
  const action = String(body.action || body.entry || '').trim();
  if (kind !== 'plugin' && kind !== 'tool') {
    throw new Error(`Invalid extension kind: ${kind}`);
  }
  const index = await readExtensionIndex();
  const extension = index.extensions.find((item) => item.kind === kind && item.slug === slug && item.enabled !== false);
  if (!extension) {
    throw new Error(`Extension is not registered: ${kind}:${slug}`);
  }
  if (extension.runtime?.implemented !== true) {
    throw new Error(`Extension ${kind}:${slug} is registered but has no implemented executor yet`);
  }

  if (kind === 'tool' && slug === 'table-profiler') {
    const result = await runTableProfiler(body.input || body.arguments || {});
    return {
      ok: true,
      extension: { kind, slug, action: action || 'table.profile' },
      result,
    };
  }

  throw new Error(`No executor is available for ${kind}:${slug}`);
}

async function installSkill(body) {
  const skill = normalizeSkillForIndex(body);
  const skillMarkdown = String(body.skillMarkdown || body.content || '').trim();
  if (!skillMarkdown) {
    throw new Error('skillMarkdown is required');
  }

  await rm(disabledSkillDir(skill.slug), { recursive: true, force: true });
  const basePath = `skills/${skill.slug}`;
  await writeWorkspaceFile(`${basePath}/SKILL.md`, skillMarkdown.endsWith('\n') ? skillMarkdown : `${skillMarkdown}\n`);
  await writeWorkspaceFile(`${basePath}/skill.json`, JSON.stringify(skill, null, 2));
  await chmodTree(activeSkillDir(skill.slug), { dir: 0o2775, file: 0o664 });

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
  if (systemSkillSlugs.has(slug) && body.enabled === false) {
    throw new Error(`System skill cannot be disabled: ${slug}`);
  }
  const index = await readSkillIndex();
  await reconcileSkillFiles(index);
  const current = index.installed.find((item) => item.slug === slug);
  if (!current) {
    throw new Error(`Skill is not installed: ${slug}`);
  }
  const next = {
    ...current,
    enabled: typeof body.enabled === 'boolean' ? body.enabled : current.enabled,
    updatedAt: new Date().toISOString(),
  };
  if (next.enabled !== false) {
    await ensureSkillActive(slug);
  } else {
    await ensureSkillInactive(slug);
  }
  const installed = index.installed.map((item) => (item.slug === slug ? next : item));
  await writeSkillIndex({ version: 1, installed });
  return { ok: true, skill: next };
}

async function uninstallSkill(slugValue) {
  const slug = safeSkillSlug(slugValue);
  if (systemSkillSlugs.has(slug)) {
    throw new Error(`System skill cannot be uninstalled: ${slug}`);
  }
  const index = await readSkillIndex();
  await reconcileSkillFiles(index);
  const current = index.installed.find((item) => item.slug === slug);
  if (!current) {
    throw new Error(`Skill is not installed: ${slug}`);
  }

  const installed = index.installed.filter((item) => item.slug !== slug);
  await writeSkillIndex({ version: 1, installed });
  await removeSkillFiles(slug);

  return {
    ok: true,
    removed: current,
    skills: installed,
    restartRequired: false,
  };
}

async function installedSkillsContext() {
  const index = await readSkillIndex();
  await reconcileSkillFiles(index);
  const enabled = index.installed.filter((skill) => skill.enabled !== false);
  if (!enabled.length) return '';
  return [
    '## Installed Skills',
    '',
    'The following reviewed skills are installed in this isolated workspace. Use them when the user request matches their description.',
    'Only enabled skills under /workspace/skills are usable. Disabled or uninstalled skills are not part of the active workspace context and must not be used.',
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

function compactJson(value, maxLength = 1200) {
  if (!value) return '';
  const text = JSON.stringify(value);
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

async function registeredExtensionsContext() {
  const index = await readExtensionIndex();
  const enabled = index.extensions.filter((extension) => extension.enabled !== false);
  if (!enabled.length) return '';

  return [
    '## Registered Tools and Plugins',
    '',
    'The following extensions are registered in this isolated workspace. Use them when the user request matches their description.',
    'Invoke implemented extensions with POST http://127.0.0.1:8787/agent/extensions/invoke using JSON {"kind":"tool|plugin","slug":"...","action":"...","input":{...}}.',
    'If runtime.implemented is false, explain that the extension is registered as a contract but cannot execute yet.',
    '',
    ...enabled.map((extension) => [
      `### ${extension.name} (${extension.kind}:${extension.slug})`,
      `- Version: ${extension.version}`,
      `- Summary: ${extension.summary || 'No summary provided.'}`,
      extension.entry ? `- Entry: ${extension.entry}` : '',
      extension.runtime ? `- Runtime: ${extension.runtime.implemented ? 'implemented' : 'contract-only'}${extension.runtime.executor ? ` via ${extension.runtime.executor}` : ''}` : '- Runtime: contract-only',
      extension.permissions?.length ? `- Permissions: ${extension.permissions.map((permission) => `${permission.scope}${permission.required === false ? ' optional' : ''}`).join(', ')}` : '',
      extension.confirmation?.required ? `- Confirmation required: ${extension.confirmation.reason || extension.confirmation.riskLevel || 'yes'}` : '',
      extension.inputSchema ? `- Input schema: ${compactJson(extension.inputSchema)}` : '',
      extension.outputSchema ? `- Output schema: ${compactJson(extension.outputSchema)}` : '',
      '',
    ].filter(Boolean).join('\n')),
  ].join('\n');
}

async function installedBundlesContext() {
  const index = await readBundleIndex();
  const enabled = index.bundles.filter((bundle) => bundle.enabled !== false);
  if (!enabled.length) return '';

  return [
    '## Installed Capability Bundles',
    '',
    'The following capability bundles are installed as task templates. Use them when the user request matches their useWhen list. A bundle is not a sub-agent; it is a workflow template that tells you which skills, tools, and plugins to combine.',
    '',
    ...enabled.map((bundle) => {
      const dependencies = bundle.dependencies || { skills: [], tools: [], plugins: [] };
      return [
        `### ${bundle.name} (bundle:${bundle.slug})`,
        `- Summary: ${bundle.summary || 'No summary provided.'}`,
        bundle.useWhen?.length ? `- Use when: ${bundle.useWhen.join(' | ')}` : '',
        `- Skills: ${dependencies.skills?.join(', ') || 'none'}`,
        `- Tools: ${dependencies.tools?.join(', ') || 'none'}`,
        `- Plugins: ${dependencies.plugins?.join(', ') || 'none'}`,
        bundle.workflow?.length ? `- Workflow: ${bundle.workflow.join(' -> ')}` : '',
        `- Template skill: /workspace/skills/bundle-${bundle.slug}/SKILL.md`,
        '',
      ].filter(Boolean).join('\n');
    }),
  ].join('\n');
}

async function capabilityCenterContext() {
  const items = await listCapabilityCenter();
  if (!items.length) return '';
  const preview = items.slice(0, 20).map((item) => [
    `### ${item.name} (${item.kind}:${item.slug})`,
    `- Summary: ${item.summary || 'No summary provided.'}`,
    item.entry ? `- Entry: ${item.entry}` : '',
    item.permissions?.length ? `- Permissions: ${item.permissions.map((permission) => permission.scope).join(', ')}` : '',
    item.confirmation?.required ? `- Confirmation: required (${item.confirmation.riskLevel || 'medium'})` : '',
    '',
  ].filter(Boolean).join('\n'));

  return [
    '## Capability Center',
    '',
    'The sidecar exposes a capability catalog preview at GET http://127.0.0.1:8787/agent/capabilities and installs selected capabilities with POST http://127.0.0.1:8787/agent/capabilities/install.',
    'Catalog previews contain only names, short descriptions, tags, permissions, and dependency metadata. Full skill instructions become available only after installation, when the sidecar writes them into /workspace/skills/<slug>/SKILL.md.',
    'When the user asks about 能力中心, installing skills, adding tools, configuring plugins, or finding a capability, use the 能力中心 skill and sidecar endpoints before acting.',
    '',
    'Catalog preview:',
    '',
    ...preview,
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

  await ensureSystemSkillsInstalled();
  const fileSections = availableFiles
    .map((file) => `## ${file.name}\n${file.content.trim()}`)
    .join('\n\n');
  const skillsContext = await installedSkillsContext();
  const bundlesContext = await installedBundlesContext();
  const extensionsContext = await registeredExtensionsContext();
  const capabilitiesContext = await capabilityCenterContext();

  return [
    'You are running inside XuanZhi Assistant. The following files are the initialized, persistent profile for this isolated agent workspace.',
    'Use them as authoritative context for user identity, agent identity, response style, memory, and bootstrap state.',
    'Do not ask the user to introduce themselves when this context already contains their profile. Do not claim initialization is incomplete.',
    '',
    fileSections,
    skillsContext ? `\n${skillsContext}` : '',
    bundlesContext ? `\n${bundlesContext}` : '',
    extensionsContext ? `\n${extensionsContext}` : '',
    capabilitiesContext ? `\n${capabilitiesContext}` : '',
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
  const installedSystemSkills = await ensureSystemSkillsInstalled();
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
    installedSystemSkills,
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

async function ensureOpenClawCliStateDir() {
  const stateDir = workspacePath('.xuanzhi/openclaw-cli-state');
  await mkdir(stateDir, { recursive: true });
  return stateDir;
}

function spawnOpenClawAgent(message, options = {}) {
  const { agentId, sessionKey } = resolveOpenClawRunOptions(options);
  const cliStateDir = workspacePath('.xuanzhi/openclaw-cli-state');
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
      OPENCLAW_STATE_DIR: cliStateDir,
      OPENCLAW_CONFIG_PATH: process.env.OPENCLAW_CONFIG_PATH ?? `${workspace}/config/openclaw.json`,
    },
    cwd: workspace,
  });
}

async function runOpenClawAgent(message, options = {}) {
  await ensureOpenClawCliStateDir();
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
  const incoming = String(next || '');
  if (!incoming) return current || '';
  if (!current) return incoming;
  if (incoming.startsWith(current)) return incoming;
  if (current.endsWith(incoming) || current.includes(incoming)) return current;

  const trimmedCurrent = current.trim();
  const trimmedIncoming = incoming.trim();
  if (trimmedCurrent && trimmedIncoming) {
    if (trimmedIncoming.startsWith(trimmedCurrent)) return incoming;
    if (trimmedCurrent.endsWith(trimmedIncoming) || trimmedCurrent.includes(trimmedIncoming)) return current;
  }

  const maxOverlap = Math.min(current.length, incoming.length);
  for (let size = maxOverlap; size > 0; size -= 1) {
    if (current.slice(-size) === incoming.slice(0, size)) {
      return `${current}${incoming.slice(size)}`;
    }
  }

  for (let size = maxOverlap; size >= 24; size -= 1) {
    if (current.slice(-size).trim() === incoming.slice(0, size).trim()) {
      return `${current}${incoming.slice(size)}`;
    }
  }

  const currentLines = current.split(/\r?\n/);
  const incomingLines = incoming.split(/\r?\n/);
  if (incomingLines.length >= 2 && currentLines.length >= 2) {
    const tail = currentLines.slice(-incomingLines.length).join('\n').trim();
    const head = incomingLines.join('\n').trim();
    if (tail === head) return current;
  }

  return `${current}${incoming}`;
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
    return text ? { type: 'assistant.fallback', content: text } : undefined;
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
  let fallbackAssistantText = '';
  let seenChatText = false;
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
            seenChatText = true;
            accumulatedText = mergeGatewayText(accumulatedText, text);
            persistAssistant(accumulatedText, 'streaming');
            sendStreamEvent(res, { type: 'delta', content: accumulatedText });
          }
          return;
        }
        if (payload.state === 'final') {
          const text = extractGatewayText(payload);
          if (text) {
            seenChatText = true;
            accumulatedText = text;
          } else if (!seenChatText && fallbackAssistantText.trim()) {
            accumulatedText = fallbackAssistantText;
          }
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
        if (event.type === 'assistant.fallback') {
          if (!seenChatText && event.content) {
            fallbackAssistantText = mergeGatewayText(fallbackAssistantText, event.content);
          }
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
        if (!seenChatText && !accumulatedText.trim() && fallbackAssistantText.trim()) {
          accumulatedText = fallbackAssistantText;
        }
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

  if (req.method === 'POST' && url.pathname === '/agent/workspace-files/read') {
    try {
      const body = await readJson(req);
      const file = await readWorkspaceAsset(body.path);

      sendJson(res, 200, {
        ok: true,
        workspace,
        file,
      });
    } catch (error) {
      sendJson(res, 404, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/workspace-files/list') {
    try {
      const body = await readJson(req);
      const files = await listWorkspaceAssets(body);

      sendJson(res, 200, {
        ok: true,
        workspace,
        files,
      });
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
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
    await reconcileSkillFiles(index);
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

  if (req.method === 'GET' && url.pathname === '/agent/bundles') {
    const index = await readBundleIndex();
    sendJson(res, 200, {
      ok: true,
      workspace,
      bundles: index.bundles,
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/agent/capabilities') {
    try {
      const q = url.searchParams.get('q') || '';
      const capabilities = await listCapabilityCenter(q);
      sendJson(res, 200, {
        ok: true,
        workspace,
        capabilities,
        bins: [...new Set(capabilities.map((item) => item.kind))],
      });
    } catch (error) {
      sendJson(res, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/agent/capabilities/')) {
    try {
      const [, , , kind, encodedSlug] = url.pathname.split('/');
      const item = await getCapabilityCenterItem(kind, decodeURIComponent(encodedSlug || ''));
      if (!item) {
        sendJson(res, 404, { ok: false, error: 'Capability not found' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        workspace,
        capability: stripCapabilityInstallPayload(item),
      });
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/capabilities/install') {
    try {
      const body = await readJson(req);
      const result = await installCapabilityCenterItem(body);
      sendJson(res, 201, {
        ...result,
        workspace,
      });
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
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

  if (req.method === 'DELETE' && url.pathname.startsWith('/agent/extensions/')) {
    try {
      const [, , , encodedKind, encodedSlug] = url.pathname.split('/');
      const result = await unregisterExtension(
        decodeURIComponent(encodedKind || ''),
        decodeURIComponent(encodedSlug || ''),
      );
      sendJson(res, 200, result);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/bundles/install') {
    try {
      const body = await readJson(req);
      const result = await installBundle(body);
      sendJson(res, 201, result);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/agent/bundles/')) {
    try {
      const slug = decodeURIComponent(url.pathname.replace('/agent/bundles/', ''));
      const result = await uninstallBundle(slug);
      sendJson(res, 200, result);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/extensions/invoke') {
    try {
      const body = await readJson(req);
      const result = await invokeExtension(body);
      sendJson(res, 200, result);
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
    await ensureOpenClawCliStateDir();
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
