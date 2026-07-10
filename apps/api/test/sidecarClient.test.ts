import { afterEach, describe, expect, it, vi } from 'vitest';

import { SidecarClient } from '../src/runtime/sidecarClient.js';

describe('SidecarClient', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('parses NDJSON chat stream events into unified runtime events', async () => {
    const stream = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode('{"type":"status","status":"running","text":"starting"}\n'));
        controller.enqueue(encoder.encode('{"type":"delta","content":"hello"}\n{"type":"delta","content":"hello world"}\n'));
        controller.enqueue(encoder.encode('{"type":"tool","id":"tool-1","name":"read_file","status":"running","arguments":{"path":"README.md"}}\n'));
        controller.enqueue(encoder.encode('{"type":"final","ok":true,"runtimeType":"openclaw","content":"hello world","exitCode":0}\n'));
        controller.close();
      },
    });

    globalThis.fetch = vi.fn(async () => new Response(stream, {
      status: 200,
      headers: { 'content-type': 'application/x-ndjson' },
    })) as typeof fetch;

    const events: unknown[] = [];
    const result = await new SidecarClient('http://sidecar.local', 1_000).chat({
      message: 'hi',
      taskId: 'task_1',
      agentId: 'main',
      userId: 'user_1',
    }, (event) => {
      events.push(event);
    });

    expect(result).toMatchObject({
      type: 'final',
      ok: true,
      content: 'hello world',
      runtimeType: 'openclaw',
    });
    expect(events).toEqual([
      expect.objectContaining({ type: 'status', status: 'running', text: 'starting' }),
      expect.objectContaining({ type: 'text.delta', content: 'hello' }),
      expect.objectContaining({ type: 'text.delta', content: 'hello world' }),
      expect.objectContaining({
        type: 'tool',
        id: 'tool-1',
        name: 'read_file',
        status: 'running',
        arguments: { path: 'README.md' },
      }),
      expect.objectContaining({ type: 'final', ok: true, content: 'hello world' }),
    ]);
  });

  it('fails with a user-facing message when the sidecar stream ends without a final event', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"type":"status","status":"running","text":"starting"}\n'));
        controller.close();
      },
    });
    globalThis.fetch = vi.fn(async () => new Response(stream, { status: 200 })) as typeof fetch;

    await expect(new SidecarClient('http://sidecar.local', 1_000).chat({
      message: 'hi',
      taskId: 'task_1',
      agentId: 'main',
      userId: 'user_1',
    }, () => undefined)).rejects.toThrow('Agent 响应流异常结束');
  });

  it('keeps partial content when the sidecar reports an interrupted run', async () => {
    const stream = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode('{"type":"delta","content":"partial answer"}\n'));
        controller.enqueue(encoder.encode('{"type":"error","error":"Request was aborted","content":"partial answer"}\n'));
        controller.close();
      },
    });
    globalThis.fetch = vi.fn(async () => new Response(stream, { status: 200 })) as typeof fetch;

    const result = await new SidecarClient('http://sidecar.local', 1_000).chat({
      message: 'hi',
      taskId: 'task_1',
      agentId: 'main',
      userId: 'user_1',
    }, () => undefined);

    expect(result).toMatchObject({
      type: 'final',
      ok: true,
    });
    expect(result.content).toContain('partial answer');
    expect(result.content).toContain('已保留');
  });

  it('reads a workspace file through the sidecar file-space endpoint', async () => {
    globalThis.fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('http://sidecar.local/agent/workspace-files/read');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ path: '/workspace/.openclaw/workspace/report.md' });
      return new Response(JSON.stringify({
        ok: true,
        workspace: '/workspace',
        file: {
          path: '/workspace/.openclaw/workspace/report.md',
          logicalPath: '.openclaw/workspace/report.md',
          name: 'report.md',
          contentBase64: Buffer.from('# Report').toString('base64'),
          encoding: 'base64',
          sizeBytes: 8,
        },
      }), { status: 200 });
    }) as typeof fetch;

    await expect(new SidecarClient('http://sidecar.local', 1_000).readWorkspaceFile('/workspace/.openclaw/workspace/report.md'))
      .resolves
      .toMatchObject({
        ok: true,
        file: {
          logicalPath: '.openclaw/workspace/report.md',
          name: 'report.md',
          encoding: 'base64',
        },
      });
  });

  it('lists workspace files through the sidecar file-space endpoint', async () => {
    globalThis.fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('http://sidecar.local/agent/workspace-files/list');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({
        root: '.openclaw/workspace',
        maxDepth: 4,
        limit: 200,
      });
      return new Response(JSON.stringify({
        ok: true,
        workspace: '/workspace',
        files: [
          {
            path: '.openclaw/workspace/report.md',
            logicalPath: '.openclaw/workspace/report.md',
            name: 'report.md',
            sizeBytes: 8,
            mtimeMs: 123,
          },
        ],
      }), { status: 200 });
    }) as typeof fetch;

    await expect(new SidecarClient('http://sidecar.local', 1_000).listWorkspaceFiles({
      root: '.openclaw/workspace',
      maxDepth: 4,
      limit: 200,
    }))
      .resolves
      .toMatchObject({
        ok: true,
        files: [
          {
            logicalPath: '.openclaw/workspace/report.md',
            name: 'report.md',
          },
        ],
      });
  });
});
