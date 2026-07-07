import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type CapabilityBundleDependency = {
  skills: string[];
  tools: string[];
  plugins: string[];
};

export type CapabilityBundleItem = {
  slug: string;
  name: string;
  version: string;
  summary: string;
  description: string;
  tags: string[];
  category: string;
  useWhen: string[];
  dependencies: CapabilityBundleDependency;
  workflow: string[];
  outputs: string[];
  installMode: 'template';
  sourcePath: string;
};

type BundleJson = Partial<Omit<CapabilityBundleItem, 'dependencies' | 'installMode' | 'sourcePath'>> & {
  displayName?: string;
  id?: string;
  title?: string;
  skillSlugs?: string[];
  tools?: string[];
  plugins?: string[];
  dependencies?: Partial<CapabilityBundleDependency>;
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

function stableFolderSlug(folderName: string) {
  const normalized = normalizeSlug(folderName);
  if (normalized) return normalized;
  const hash = createHash('sha1').update(`bundle:${folderName}`).digest('hex').slice(0, 10);
  return `bundle-${hash}`;
}

function readJson(filePath: string): BundleJson {
  if (!existsSync(filePath)) return {};
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as BundleJson;
  } catch {
    return {};
  }
}

function readTextIfExists(filePath: string) {
  return existsSync(filePath) ? readFileSync(filePath, 'utf8') : '';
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

function toStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).map((item) => item.trim()).filter(Boolean) : [];
}

function resolveBundleDirectories() {
  const envDirs = process.env.XUANZHI_BUNDLE_DIRS
    ?.split(',')
    .map((dir) => dir.trim())
    .filter(Boolean) ?? [];

  return uniq([
    ...envDirs,
    join(process.cwd(), 'capabilities', 'bundles'),
    join(process.cwd(), '..', '..', 'capabilities', 'bundles'),
    '/app/capabilities/bundles',
    '/data/bundles',
  ]).map((dir) => resolve(dir));
}

function scanDirectory(root: string): CapabilityBundleItem[] {
  if (!existsSync(root)) return [];

  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry): CapabilityBundleItem[] => {
      const bundleDir = join(root, entry.name);
      const manifestPath = join(bundleDir, 'bundle.json');
      const fallbackManifestPath = join(bundleDir, 'capability.json');
      const readmePath = join(bundleDir, 'README.md');
      const manifest = readJson(manifestPath);
      const fallbackManifest = readJson(fallbackManifestPath);
      const json = Object.keys(manifest).length ? manifest : fallbackManifest;
      const readme = readTextIfExists(readmePath);

      if (!Object.keys(json).length && !readme) return [];

      const explicitSlug = json.slug ?? json.id;
      const slug = explicitSlug ? normalizeSlug(explicitSlug) : stableFolderSlug(entry.name);
      if (!slug) return [];

      const dependencies = json.dependencies ?? {};
      const description = json.description ?? firstParagraph(readme) ?? '';

      return [{
        slug,
        name: json.displayName ?? json.title ?? json.name ?? firstHeading(readme) ?? entry.name,
        version: json.version ?? '1.0.0',
        summary: json.summary ?? description,
        description,
        tags: toStringArray(json.tags),
        category: json.category ?? 'workflow',
        useWhen: toStringArray(json.useWhen),
        dependencies: {
          skills: toStringArray(dependencies.skills ?? json.skillSlugs),
          tools: toStringArray(dependencies.tools ?? json.tools),
          plugins: toStringArray(dependencies.plugins ?? json.plugins),
        },
        workflow: toStringArray(json.workflow),
        outputs: toStringArray(json.outputs),
        installMode: 'template',
        sourcePath: existsSync(manifestPath)
          ? manifestPath
          : existsSync(fallbackManifestPath)
            ? fallbackManifestPath
            : readmePath,
      }];
    });
}

export function listCapabilityBundles(query?: string) {
  const bySlug = new Map<string, CapabilityBundleItem>();
  for (const dir of resolveBundleDirectories()) {
    for (const item of scanDirectory(dir)) {
      bySlug.set(item.slug, item);
    }
  }

  const normalized = query?.trim().toLowerCase();
  const bundles = [...bySlug.values()].sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN'));
  if (!normalized) return bundles;

  return bundles.filter((item) => [
    item.slug,
    item.name,
    item.summary,
    item.description,
    item.category,
    ...item.tags,
    ...item.useWhen,
    ...item.dependencies.skills,
    ...item.dependencies.tools,
    ...item.dependencies.plugins,
  ].join('\n').toLowerCase().includes(normalized));
}

export function getCapabilityBundle(slug: string) {
  return listCapabilityBundles().find((item) => item.slug === normalizeSlug(slug));
}
