import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config/env.js';
import { buildDeviceInfo } from '../src/routes/deviceRoutes.js';

describe('device discovery routes', () => {
  it('reports sidecar runtime without advertising the legacy Gateway as active', () => {
    const config = loadConfig({
      XUANZHI_RUNTIME_DEFAULT: 'sidecar',
      XUANZHI_RUNTIME_CONTAINERS: 'true',
      XUANZHI_AGENT_SIDECAR_URL: 'http://openclaw-sidecar:8787',
      OPENCLAW_WS_URL: '',
    });

    const info = buildDeviceInfo({ config } as Parameters<typeof buildDeviceInfo>[0]);

    expect(info.runtime).toMatchObject({
      mode: 'sidecar',
      containers: true,
      sidecarUrl: 'http://openclaw-sidecar:8787',
    });
    expect(info.gateway).toEqual({
      type: 'legacy-openclaw',
      enabled: false,
      url: null,
    });
  });

  it('keeps legacy Gateway fields available when explicitly running legacy mode', () => {
    const config = loadConfig({
      XUANZHI_RUNTIME_DEFAULT: 'legacy-openclaw',
      OPENCLAW_WS_URL: 'ws://127.0.0.1:18789',
    });

    const info = buildDeviceInfo({ config } as Parameters<typeof buildDeviceInfo>[0]);

    expect(info.runtime.mode).toBe('legacy-openclaw');
    expect(info.gateway).toEqual({
      type: 'openclaw',
      enabled: true,
      url: 'ws://127.0.0.1:18789',
    });
  });
});
