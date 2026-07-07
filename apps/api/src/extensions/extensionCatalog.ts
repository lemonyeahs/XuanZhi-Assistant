import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type CapabilityExtensionKind = 'plugin' | 'tool';

export type CapabilityExtensionPermission = {
  scope: string;
  reason: string;
  required?: boolean;
};

export type CapabilityExtensionConfirmation = {
  required: boolean;
  reason?: string;
  riskLevel?: 'low' | 'medium' | 'high';
  actions?: string[];
};

export type CapabilityExtensionRuntime = {
  executor?: string;
  implemented?: boolean;
  entrypoint?: string;
};

export type CapabilityExtensionItem = {
  slug: string;
  kind: CapabilityExtensionKind;
  name: string;
  version: string;
  summary: string;
  description: string;
  tags: string[];
  entry?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  permissions?: CapabilityExtensionPermission[];
  confirmation?: CapabilityExtensionConfirmation;
  runtime?: CapabilityExtensionRuntime;
  sourcePath: string;
};

type ExtensionJson = Partial<Omit<CapabilityExtensionItem, 'kind' | 'sourcePath'>> & {
  displayName?: string;
  id?: string;
  title?: string;
  type?: CapabilityExtensionKind;
  kind?: CapabilityExtensionKind;
  description?: string;
  descrbtion?: string;
};

function uniq(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

function normalizeSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function stableFolderSlug(kind: CapabilityExtensionKind, folderName: string) {
  const normalized = normalizeSlug(folderName);
  if (normalized) return normalized;
  const hash = createHash('sha1').update(`${kind}:${folderName}`).digest('hex').slice(0, 10);
  return `${kind}-${hash}`;
}

function firstHeading(markdown: string) {
  return markdown.match(/^#\s+(.+)$/m)?.[1]?.trim();
}

function firstParagraph(markdown: string) {
  return markdown
    .replace(/^---[\s\S]*?\n---/, '')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .find((block) => block && !block.startsWith('#'))
    ?.replace(/\s+/g, ' ')
    .slice(0, 260);
}

function readJson(filePath: string): ExtensionJson {
  if (!existsSync(filePath)) return {};
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as ExtensionJson;
  } catch {
    return {};
  }
}

function readTextIfExists(filePath: string) {
  return existsSync(filePath) ? readFileSync(filePath, 'utf8') : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizePermissions(value: unknown): CapabilityExtensionPermission[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const permissions = value
    .filter(isRecord)
    .map((item) => ({
      scope: String(item.scope ?? '').trim(),
      reason: String(item.reason ?? '').trim(),
      required: typeof item.required === 'boolean' ? item.required : undefined,
    }))
    .filter((item) => item.scope && item.reason);
  return permissions.length ? permissions : undefined;
}

function normalizeConfirmation(value: unknown): CapabilityExtensionConfirmation | undefined {
  if (!isRecord(value)) return undefined;
  return {
    required: value.required === true,
    reason: typeof value.reason === 'string' ? value.reason : undefined,
    riskLevel: value.riskLevel === 'low' || value.riskLevel === 'medium' || value.riskLevel === 'high'
      ? value.riskLevel
      : undefined,
    actions: Array.isArray(value.actions) ? value.actions.map(String).filter(Boolean) : undefined,
  };
}

function normalizeRuntime(value: unknown): CapabilityExtensionRuntime | undefined {
  if (!isRecord(value)) return undefined;
  return {
    executor: typeof value.executor === 'string' ? value.executor : undefined,
    implemented: typeof value.implemented === 'boolean' ? value.implemented : undefined,
    entrypoint: typeof value.entrypoint === 'string' ? value.entrypoint : undefined,
  };
}

function resolveExtensionDirectories(kind: CapabilityExtensionKind) {
  const envKey = kind === 'plugin' ? 'XUANZHI_PLUGIN_DIRS' : 'XUANZHI_TOOL_DIRS';
  const folderName = kind === 'plugin' ? 'plugins' : 'tools';
  const envDirs = process.env[envKey]
    ?.split(',')
    .map((dir) => dir.trim())
    .filter(Boolean) ?? [];

  return uniq([
    ...envDirs,
    join(process.cwd(), 'capabilities', folderName),
    join(process.cwd(), '..', '..', 'capabilities', folderName),
    `/app/capabilities/${folderName}`,
    `/data/${folderName}`,
  ]).map((dir) => resolve(dir));
}

function scanDirectory(root: string, kind: CapabilityExtensionKind): CapabilityExtensionItem[] {
  if (!existsSync(root)) return [];

  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry): CapabilityExtensionItem[] => {
      const extensionDir = join(root, entry.name);
      const manifestName = kind === 'plugin' ? 'plugin.json' : 'tool.json';
      const manifestPath = join(extensionDir, manifestName);
      const fallbackManifestPath = join(extensionDir, 'capability.json');
      const readmePath = join(extensionDir, 'README.md');
      const manifest = readJson(manifestPath);
      const fallbackManifest = readJson(fallbackManifestPath);
      const json = Object.keys(manifest).length ? manifest : fallbackManifest;
      const readme = readTextIfExists(readmePath);

      if (!Object.keys(json).length && !readme) return [];

      const explicitSlug = json.slug ?? json.id;
      const slug = explicitSlug ? normalizeSlug(explicitSlug) : stableFolderSlug(kind, entry.name);
      if (!slug) return [];

      const description = json.description
        ?? json.descrbtion
        ?? firstParagraph(readme)
        ?? '';

      return [{
        slug,
        kind: json.kind ?? json.type ?? kind,
        name: json.displayName ?? json.title ?? json.name ?? firstHeading(readme) ?? entry.name,
        version: json.version ?? '1.0.0',
        summary: json.summary ?? description,
        description,
        tags: Array.isArray(json.tags) ? json.tags : [],
        entry: json.entry,
        inputSchema: isRecord(json.inputSchema) ? json.inputSchema : undefined,
        outputSchema: isRecord(json.outputSchema) ? json.outputSchema : undefined,
        permissions: normalizePermissions(json.permissions),
        confirmation: normalizeConfirmation(json.confirmation),
        runtime: normalizeRuntime(json.runtime),
        sourcePath: existsSync(manifestPath)
          ? manifestPath
          : existsSync(fallbackManifestPath)
            ? fallbackManifestPath
            : readmePath,
      }];
    });
}

export function listCapabilityExtensions(query?: string) {
  const byKey = new Map<string, CapabilityExtensionItem>();
  for (const kind of ['plugin', 'tool'] as const) {
    for (const dir of resolveExtensionDirectories(kind)) {
      for (const item of scanDirectory(dir, kind)) {
        byKey.set(`${item.kind}:${item.slug}`, item);
      }
    }
  }

  const normalized = query?.trim().toLowerCase();
  const extensions = [...byKey.values()].sort((left, right) => (
    left.kind === right.kind
      ? left.name.localeCompare(right.name, 'zh-Hans-CN')
      : left.kind.localeCompare(right.kind)
  ));
  if (!normalized) return extensions;

  return extensions.filter((item) => [
    item.slug,
    item.kind,
    item.name,
    item.summary,
    item.description,
    ...item.tags,
  ].join('\n').toLowerCase().includes(normalized));
}

export function getCapabilityExtension(kind: CapabilityExtensionKind, slug: string) {
  return listCapabilityExtensions().find((item) => item.kind === kind && item.slug === slug);
}
