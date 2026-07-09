import { describe, expect, it } from 'vitest';

import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';

describe('skill catalog routes', () => {
  it('returns only preview metadata from the public skill detail endpoint', async () => {
    const app = buildApp(loadConfig({
      XUANZHI_API_TOKEN: 'test-token',
      XUANZHI_RUNTIME_DEFAULT: 'sidecar',
      XUANZHI_RUNTIME_CONTAINERS: 'true',
      XUANZHI_AGENT_SIDECAR_URL: '',
    }));
    await app.ready();

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/skills/catalog/capability-center',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body).toMatchObject({
        slug: 'capability-center',
        name: expect.any(String),
        summary: expect.any(String),
      });
      expect(body).not.toHaveProperty('skillMarkdown');
      expect(body).not.toHaveProperty('markdownOverview');
      expect(body).not.toHaveProperty('markdownSections');
      expect(JSON.stringify(body)).not.toContain('## 使用时机');
    } finally {
      await app.close();
    }
  });
});
