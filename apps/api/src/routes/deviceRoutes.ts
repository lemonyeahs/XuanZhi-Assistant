import type { FastifyInstance } from 'fastify';

import type { AppDependencies } from '../app/dependencies.js';

export function buildDeviceInfo(dependencies: AppDependencies) {
  const { config } = dependencies;
  const runtimeMode = config.runtime.defaultType;
  const legacyGatewayEnabled = runtimeMode === 'legacy-openclaw' && Boolean(config.openclaw.wsUrl);

  return {
    name: config.device.name,
    deviceId: config.device.id,
    version: config.device.version,
    apiBaseUrl: config.device.publicBaseUrl,
    deploymentMode: config.device.deploymentMode,
    features: {
      pwa: config.features.pwa,
      desktopShell: config.features.desktopShell,
      runtimeContainers: config.features.runtimeContainers,
    },
    modelProvider: {
      type: config.modelProvider.type,
      baseUrl: config.modelProvider.baseUrl,
      model: config.modelProvider.model,
    },
    runtime: {
      mode: runtimeMode,
      containers: config.features.runtimeContainers,
      sidecarUrl: runtimeMode === 'sidecar' ? config.runtime.sidecarUrl ?? null : null,
      sidecarRequestTimeoutMs: config.runtime.sidecarRequestTimeoutMs,
    },
    gateway: {
      type: legacyGatewayEnabled ? 'openclaw' : 'legacy-openclaw',
      enabled: legacyGatewayEnabled,
      url: legacyGatewayEnabled ? config.openclaw.wsUrl : null,
    },
  };
}

export function registerDeviceRoutes(app: FastifyInstance, dependencies: AppDependencies) {
  app.get('/.well-known/xuanzhi-device', async () => buildDeviceInfo(dependencies));
  app.get('/api/device/info', async () => buildDeviceInfo(dependencies));
}
