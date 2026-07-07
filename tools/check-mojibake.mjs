import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const roots = [
  'apps/web/src',
  'apps/web/dist',
  'apps/api/src',
  'capabilities',
  'docs',
  'packages/shared/src',
  'deploy',
  'templates/agents/openclaw',
];

const extensions = new Set(['.ts', '.tsx', '.js', '.mjs', '.css', '.json', '.md', '.yml', '.yaml']);
const suspiciousCodePoints = new Set([
  0x00c2,
  0x00c3,
  0x00e3,
  0x00e4,
  0x00e5,
  0x00e6,
  0x00e7,
  0x00e8,
  0x00e9,
  0xfffd,
]);

const knownChineseMojibakeFragments = [
  '涓婁笅',
  '鏂囦欢',
  '璺緞',
  '涓嶅瓨',
  '鏃犳晥',
];

function hasKnownBadSequence(content) {
  return content.includes('\u00e3\u20ac')
    || content.includes('\u00ef\u00bc')
    || content.includes('\u00e2\u201d')
    || content.includes('\u00e2\u0080')
    || content.includes('\u00c2\u00b7')
    || knownChineseMojibakeFragments.some((fragment) => content.includes(fragment));
}

function hasSuspiciousCodePoint(content) {
  for (let index = 0; index < content.length; index += 1) {
    if (suspiciousCodePoints.has(content.charCodeAt(index))) {
      return index;
    }
  }
  return -1;
}

function extensionOf(filePath) {
  const index = filePath.lastIndexOf('.');
  return index >= 0 ? filePath.slice(index) : '';
}

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(path, files);
    } else if (extensions.has(extensionOf(entry.name))) {
      files.push(path);
    }
  }
  return files;
}

const matches = [];

for (const root of roots) {
  for (const filePath of walk(root)) {
    const content = readFileSync(filePath, 'utf8');
    const suspiciousIndex = hasSuspiciousCodePoint(content);
    if (suspiciousIndex >= 0 || hasKnownBadSequence(content)) {
      matches.push({
        filePath,
        suspiciousIndex,
        preview: JSON.stringify(content.slice(Math.max(0, suspiciousIndex - 24), suspiciousIndex + 80)),
      });
    }
  }
}

if (matches.length > 0) {
  console.error('Possible mojibake found:');
  for (const match of matches) {
    console.error(`${match.filePath}:${Math.max(1, match.suspiciousIndex)} ${match.preview}`);
  }
  process.exit(1);
}

console.log('No mojibake signatures found.');
