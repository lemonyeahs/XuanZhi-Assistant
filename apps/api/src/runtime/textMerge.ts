function normalizeForContainment(value: string) {
  return value.trim().replace(/\s+/g, ' ');
}

function isRepeatedLineBlock(current: string, next: string) {
  const currentLines = new Set(current.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
  const nextLines = next.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (nextLines.length === 0) return false;
  const longLines = nextLines.filter((line) => line.length >= 24);
  return longLines.length > 0 && longLines.every((line) => currentLines.has(line));
}

function findLargestExactOverlap(current: string, next: string) {
  const maxOverlap = Math.min(current.length, next.length);
  for (let size = maxOverlap; size > 0; size -= 1) {
    if (current.slice(-size) === next.slice(0, size)) {
      return size;
    }
  }
  return 0;
}

function findLargestNormalizedSuffixOverlap(current: string, next: string) {
  const maxOverlap = Math.min(current.length, next.length);
  const minimumUsefulOverlap = 24;
  for (let size = maxOverlap; size >= minimumUsefulOverlap; size -= 1) {
    if (current.slice(-size).trim() === next.slice(0, size).trim()) {
      return size;
    }
  }
  return 0;
}

export function mergeRuntimeTextDelta(current: string, next: string) {
  if (!next) return current;
  if (!current) return next;
  if (next.startsWith(current)) return next;
  if (current.endsWith(next)) return current;
  if (current.includes(next)) return current;
  if (isRepeatedLineBlock(current, next)) return current;

  const normalizedCurrent = normalizeForContainment(current);
  const normalizedNext = normalizeForContainment(next);
  if (normalizedCurrent && normalizedNext) {
    if (normalizedNext.startsWith(normalizedCurrent)) {
      return next;
    }
    if (normalizedCurrent.endsWith(normalizedNext) || normalizedCurrent.includes(normalizedNext)) {
      return current;
    }
  }

  const exactOverlap = findLargestExactOverlap(current, next);
  if (exactOverlap > 0) {
    return `${current}${next.slice(exactOverlap)}`;
  }

  const normalizedOverlap = findLargestNormalizedSuffixOverlap(current, next);
  if (normalizedOverlap > 0) {
    return `${current}${next.slice(normalizedOverlap)}`;
  }

  return `${current}${next}`;
}
