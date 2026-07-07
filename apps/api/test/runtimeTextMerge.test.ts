import { describe, expect, it } from 'vitest';

import { mergeRuntimeTextDelta } from '../src/runtime/textMerge.js';

describe('mergeRuntimeTextDelta', () => {
  it('keeps full-content snapshots instead of appending them', () => {
    expect(mergeRuntimeTextDelta('hello', 'hello world')).toBe('hello world');
  });

  it('appends ordinary incremental chunks', () => {
    expect(mergeRuntimeTextDelta('hello ', 'world')).toBe('hello world');
  });

  it('drops repeated long lines that already appeared in the response', () => {
    const line = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0dQJ';
    expect(mergeRuntimeTextDelta(`${line}\n${line}\n`, `${line}\n${line}\n`)).toBe(`${line}\n${line}\n`);
  });

  it('handles overlapping suffix and prefix text', () => {
    expect(mergeRuntimeTextDelta('abc def', 'def ghi')).toBe('abc def ghi');
  });
});
