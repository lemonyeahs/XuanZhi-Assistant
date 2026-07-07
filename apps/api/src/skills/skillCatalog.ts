import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

export type SkillCategory = 'bundle' | 'crypto' | 'research' | 'email' | 'productivity' | 'document' | 'data' | 'development' | 'system';

export type SkillCatalogItem = {
  slug: string;
  name: string;
  version: string;
  category: SkillCategory;
  summary: string;
  description: string;
  tags: string[];
  riskLevel: 'low' | 'medium' | 'high';
  allowedRoles: Array<'user' | 'admin'>;
  skillMarkdown: string;
  source: 'builtin' | 'filesystem';
  sourcePath?: string;
};

type SkillJson = Partial<Omit<SkillCatalogItem, 'allowedRoles' | 'riskLevel' | 'skillMarkdown' | 'source'>> & {
  allowedRoles?: Array<'user' | 'admin'>;
  riskLevel?: 'low' | 'medium' | 'high';
  description?: string;
  descrbtion?: string;
};

const validCategory = new Set([
  'bundle',
  'crypto',
  'research',
  'email',
  'productivity',
  'document',
  'data',
  'development',
  'system',
]);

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
  const hash = createHash('sha1').update(folderName).digest('hex').slice(0, 10);
  return `skill-${hash}`;
}

function parseFrontMatter(markdown: string) {
  if (!markdown.startsWith('---')) return {};
  const end = markdown.indexOf('\n---', 3);
  if (end < 0) return {};

  const meta: Record<string, string | string[]> = {};
  for (const rawLine of markdown.slice(3, end).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value.startsWith('[') && value.endsWith(']')) {
      meta[key] = value
        .slice(1, -1)
        .split(',')
        .map((item) => item.trim().replace(/^(['"])(.*)\1$/, '$2'))
        .filter(Boolean);
    } else {
      meta[key] = value;
    }
  }
  return meta;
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
    .slice(0, 220);
}

function readJson(filePath: string): SkillJson {
  if (!existsSync(filePath)) return {};
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as SkillJson;
  } catch {
    return {};
  }
}

function textMetaValue(meta: Record<string, string | string[]>, key: string) {
  const value = meta[key];
  return typeof value === 'string' ? value : undefined;
}

function listMetaValue(meta: Record<string, string | string[]>, key: string) {
  const value = meta[key];
  return Array.isArray(value) ? value : typeof value === 'string' ? value.split(',').map((item) => item.trim()) : undefined;
}

function resolveBuiltinSkillDirectories() {
  return uniq([
    join(process.cwd(), 'capabilities', 'skills'),
    join(process.cwd(), '..', '..', 'capabilities', 'skills'),
    '/app/capabilities/skills',
  ]).map((dir) => resolve(dir));
}

function resolveExternalSkillDirectories() {
  const envDirs = process.env.XUANZHI_SKILL_DIRS
    ?.split(',')
    .map((dir) => dir.trim())
    .filter(Boolean) ?? [];

  return uniq([
    ...envDirs,
    '/data/skills',
  ]).map((dir) => resolve(dir));
}

function scanDirectory(root: string, source: SkillCatalogItem['source']): SkillCatalogItem[] {
  if (!existsSync(root)) return [];

  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry): SkillCatalogItem[] => {
      const skillDir = join(root, entry.name);
      const markdownPath = join(skillDir, 'SKILL.md');
      if (!existsSync(markdownPath)) return [];

      const skillMarkdown = readFileSync(markdownPath, 'utf8');
      const json = readJson(join(skillDir, 'skill.json'));
      const frontMatter = parseFrontMatter(skillMarkdown);
      const explicitSlug = json.slug ?? textMetaValue(frontMatter, 'slug');
      const slug = explicitSlug ? normalizeSlug(explicitSlug) : stableFolderSlug(entry.name);
      if (!slug) return [];

      const category = json.category ?? textMetaValue(frontMatter, 'category') ?? 'productivity';
      const riskLevel = json.riskLevel ?? textMetaValue(frontMatter, 'riskLevel') ?? 'low';
      const tags = json.tags ?? listMetaValue(frontMatter, 'tags') ?? [];
      const allowedRoles = json.allowedRoles ?? listMetaValue(frontMatter, 'allowedRoles') as Array<'user' | 'admin'> | undefined;
      const description = json.description
        ?? json.descrbtion
        ?? textMetaValue(frontMatter, 'description')
        ?? textMetaValue(frontMatter, 'descrbtion')
        ?? firstParagraph(skillMarkdown)
        ?? '';

      return [{
        slug,
        name: json.name ?? textMetaValue(frontMatter, 'name') ?? firstHeading(skillMarkdown) ?? entry.name,
        version: json.version ?? textMetaValue(frontMatter, 'version') ?? '1.0.0',
        category: validCategory.has(category) ? category as SkillCategory : 'productivity',
        summary: json.summary ?? textMetaValue(frontMatter, 'summary') ?? description,
        description,
        tags,
        riskLevel: ['low', 'medium', 'high'].includes(riskLevel) ? riskLevel as SkillCatalogItem['riskLevel'] : 'low',
        allowedRoles: allowedRoles?.filter((role) => role === 'user' || role === 'admin').length
          ? allowedRoles.filter((role) => role === 'user' || role === 'admin')
          : ['user', 'admin'],
        skillMarkdown,
        source,
        sourcePath: markdownPath,
      }];
    });
}

export function listSkillCatalog(query?: string) {
  const bySlug = new Map<string, SkillCatalogItem>();
  for (const dir of resolveBuiltinSkillDirectories()) {
    for (const skill of scanDirectory(dir, 'builtin')) {
      bySlug.set(skill.slug, skill);
    }
  }
  for (const dir of resolveExternalSkillDirectories()) {
    for (const skill of scanDirectory(dir, 'filesystem')) {
      bySlug.set(skill.slug, skill);
    }
  }

  const normalized = query?.trim().toLowerCase();
  const skills = [...bySlug.values()].sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN'));
  if (!normalized) return skills;

  return skills.filter((skillItem) => {
    const haystack = [
      skillItem.slug,
      skillItem.name,
      skillItem.summary,
      skillItem.description,
      skillItem.category,
      ...skillItem.tags,
    ].join('\n').toLowerCase();
    return haystack.includes(normalized);
  });
}

export function getSkillCatalogItem(slug: string) {
  return listSkillCatalog().find((skillItem) => skillItem.slug === slug);
}
