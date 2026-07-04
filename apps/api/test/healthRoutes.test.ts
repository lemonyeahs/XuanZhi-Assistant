import { describe, expect, it, vi } from 'vitest';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';

describe('health routes', () => {
  it('reports ok when sidecar mode uses dedicated runtime containers', async () => {
    const app = buildApp(loadConfig({
      XUANZHI_API_TOKEN: 'test-token',
      XUANZHI_RUNTIME_DEFAULT: 'sidecar',
      XUANZHI_RUNTIME_CONTAINERS: 'true',
      XUANZHI_AGENT_SIDECAR_URL: '',
    }));
    await app.ready();

    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        ok: true,
        status: 'ok',
        checks: {
          api: { status: 'ok' },
          config: { status: 'ok' },
          sidecar: { status: 'skipped' },
        },
      });
    } finally {
      await app.close();
    }
  });

  it('keeps configuration warnings separate from service availability', async () => {
    const app = buildApp(loadConfig({
      XUANZHI_RUNTIME_DEFAULT: 'sidecar',
      XUANZHI_RUNTIME_CONTAINERS: 'true',
      XUANZHI_AGENT_SIDECAR_URL: '',
    }));
    await app.ready();

    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        ok: true,
        status: 'warning',
        checks: {
          config: { status: 'warning' },
        },
      });
    } finally {
      await app.close();
    }
  });


  it('reports degraded when shared sidecar cannot be reached', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      throw new Error('sidecar offline');
    }) as typeof fetch;

    const app = buildApp(loadConfig({
      XUANZHI_API_TOKEN: 'test-token',
      XUANZHI_RUNTIME_DEFAULT: 'sidecar',
      XUANZHI_RUNTIME_CONTAINERS: 'false',
      XUANZHI_AGENT_SIDECAR_URL: 'http://sidecar.local',
    }));
    await app.ready();

    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({
        ok: false,
        status: 'degraded',
        checks: {
          sidecar: {
            status: 'degraded',
            message: 'sidecar offline',
          },
        },
      });
    } finally {
      globalThis.fetch = originalFetch;
      await app.close();
    }
  });
});
