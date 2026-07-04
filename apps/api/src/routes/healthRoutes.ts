import type { FastifyInstance } from 'fastify';

import type { AppDependencies } from '../app/dependencies.js';
import { SidecarClient } from '../runtime/sidecarClient.js';

type HealthCheckStatus = 'degraded' | 'ok' | 'skipped' | 'warning';

type HealthCheck = {
  status: HealthCheckStatus;
  durationMs: number;
  message?: string;
  details?: unknown;
};

function elapsedSince(startedAt: number) {
  return Date.now() - startedAt;
}

async function checkSidecar(dependencies: AppDependencies): Promise<HealthCheck> {
  const startedAt = Date.now();
  const { config } = dependencies;

  if (config.runtime.defaultType !== 'sidecar') {
    return {
      status: 'skipped',
      durationMs: elapsedSince(startedAt),
      message: 'Runtime is not configured for sidecar mode',
    };
  }

  if (!config.runtime.sidecarUrl) {
    return {
      status: config.features.runtimeContainers ? 'skipped' : 'degraded',
      durationMs: elapsedSince(startedAt),
      message: config.features.runtimeContainers
        ? 'Dedicated Agent containers are enabled; no shared sidecar URL is required'
        : 'Sidecar runtime is enabled but XUANZHI_AGENT_SIDECAR_URL is not configured',
    };
  }

  try {
    const client = new SidecarClient(config.runtime.sidecarUrl, config.runtime.sidecarRequestTimeoutMs);
    const health = await client.health(Math.min(config.runtime.sidecarRequestTimeoutMs, 3_000));
    return {
      status: health.ok ? 'ok' : 'degraded',
      durationMs: elapsedSince(startedAt),
      message: health.ok ? undefined : 'Sidecar health returned ok=false',
      details: {
        runtimeType: health.runtimeType,
        protocolVersion: health.protocolVersion,
        workspace: health.workspace,
        capabilities: health.capabilities,
      },
    };
  } catch (error) {
    return {
      status: 'degraded',
      durationMs: elapsedSince(startedAt),
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

function buildConfigCheck(dependencies: AppDependencies): HealthCheck {
  const startedAt = Date.now();
  const { config } = dependencies;
  const warnings: string[] = [];

  if (config.serviceToken === 'dev-token') {
    warnings.push('XUANZHI_API_TOKEN is using the development default');
  }
  if (config.runtime.defaultType === 'sidecar' && !config.features.runtimeContainers && !config.runtime.sidecarUrl) {
    warnings.push('Sidecar mode needs either runtime containers or XUANZHI_AGENT_SIDECAR_URL');
  }

  return {
    status: warnings.length ? 'warning' : 'ok',
    durationMs: elapsedSince(startedAt),
    message: warnings.length ? warnings.join('; ') : undefined,
    details: {
      deploymentMode: config.device.deploymentMode,
      runtime: config.runtime.defaultType,
      runtimeContainers: config.features.runtimeContainers,
      provisionOnRegister: config.runtime.provisionOnRegister,
      startProvisionedContainers: config.runtime.startProvisionedContainers,
      modelProvider: config.modelProvider.type,
      modelBaseUrlConfigured: Boolean(config.modelProvider.baseUrl),
      modelNameConfigured: Boolean(config.modelProvider.model),
    },
  };
}

export async function buildHealthReport(dependencies: AppDependencies) {
  const startedAt = Date.now();
  const checks = {
    api: {
      status: 'ok',
      durationMs: 0,
      details: {
        version: dependencies.config.device.version,
        deviceId: dependencies.config.device.id,
      },
    } satisfies HealthCheck,
    config: buildConfigCheck(dependencies),
    sidecar: await checkSidecar(dependencies),
  };

  const hasDegraded = Object.values(checks).some((check) => check.status === 'degraded');
  const hasWarning = Object.values(checks).some((check) => check.status === 'warning');
  const status = hasDegraded ? 'degraded' : hasWarning ? 'warning' : 'ok';

  return {
    ok: status !== 'degraded',
    status,
    checkedAt: new Date().toISOString(),
    durationMs: elapsedSince(startedAt),
    checks,
  };
}

export function registerHealthRoutes(app: FastifyInstance, dependencies: AppDependencies) {
  app.get('/health', async () => ({ ok: true }));
  app.get('/api/health', async (_request, reply) => {
    const report = await buildHealthReport(dependencies);
    return reply.status(report.status === 'degraded' ? 503 : 200).send(report);
  });
}
