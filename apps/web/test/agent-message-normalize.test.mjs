import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/utils/agentMessage.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText
  .replace(/import[^;]+;\n/g, '')
  .replace(/export /g, '');

const moduleUrl = `data:text/javascript;base64,${Buffer.from(`${compiled}
export { extractCodeBlocks, extractFinalAnswer, normalizeAgentMessage };
`).toString('base64')}`;
const { extractCodeBlocks, extractFinalAnswer, normalizeAgentMessage } = await import(moduleUrl);

test('markdown fences stay in the final answer instead of becoming code cards', () => {
  const content = [
    '下面是演示：',
    '',
    '```markdown',
    '## 演示 ① 密码材料初筛',
    '',
    '| 维度 | 内容 |',
    '| --- | --- |',
    '| 背景问题 | 如何判断 RSA 材料 |',
    '```',
  ].join('\n');

  assert.equal(extractCodeBlocks(content).length, 0);
  assert.match(extractFinalAnswer(content), /```markdown/);
  assert.match(extractFinalAnswer(content), /演示 ① 密码材料初筛/);
});

test('normal code fences still render as code cards', () => {
  const content = [
    '示例代码：',
    '',
    '```python',
    'print("hello")',
    '```',
  ].join('\n');

  const blocks = extractCodeBlocks(content);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].language, 'python');
  assert.equal(blocks[0].code, 'print("hello")');
  assert.equal(extractFinalAnswer(content), '示例代码：');
});

test('normalization does not duplicate markdown preview fences into copy content', () => {
  const message = {
    id: 'msg_1',
    role: 'assistant',
    taskId: 'task_1',
    content: [
      '说明：',
      '',
      '```md',
      '## 演示 ② 论文阅读助手',
      '| 维度 | 内容 |',
      '| --- | --- |',
      '| 核心方法 | NTRU |',
      '```',
    ].join('\n'),
  };

  const normalized = normalizeAgentMessage(message);
  assert.equal(normalized.codeBlocks.length, 0);
  assert.match(normalized.finalAnswer, /```md/);
  assert.equal(normalized.copyContent, normalized.finalAnswer);
});

test('tool calls become structured steps without leaking raw payloads into the answer', () => {
  const message = {
    id: 'msg_tool',
    role: 'assistant',
    taskId: 'task_tool',
    status: 'completed',
    content: [
      '已经读取完成。',
      '{"toolCallId":"tool-1","toolName":"file.read","arguments":{"path":"README.md"}}',
      '',
      '最终结论：文件内容可用。',
    ].join('\n'),
    toolCalls: [
      {
        id: 'tool-1',
        name: 'file.read',
        arguments: { path: 'README.md' },
        result: '# README\n\nHello',
        status: 'done',
      },
    ],
  };

  const normalized = normalizeAgentMessage(message);
  assert.equal(normalized.steps.length, 1);
  assert.equal(normalized.steps[0].type, 'read');
  assert.equal(normalized.steps[0].detail, 'README.md');
  assert.equal(normalized.steps[0].result, '# README\n\nHello');
  assert.doesNotMatch(normalized.finalAnswer, /toolCallId/);
  assert.match(normalized.finalAnswer, /最终结论/);
});
