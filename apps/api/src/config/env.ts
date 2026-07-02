import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, parse } from 'node:path';

export type AppConfig = {
  serviceToken: string;
  cors: {
    origin: string;
  };
  device: {
    name: string;
    id: string;
    version: string;
    publicBaseUrl: string;
    deploymentMode: string;
  };
  modelProvider: {
    type: string;
    baseUrl: string;
    model: string;
  };
  features: {
    pwa: boolean;
    desktopShell: boolean;
    runtimeContainers: boolean;
  };
  runtime: {
    defaultType: 'legacy-openclaw' | 'sidecar';
    sidecarUrl?: string;
    sidecarRequestTimeoutMs: number;
    provisionOnRegister: boolean;
    startProvisionedContainers: boolean;
  };
  openclaw: {
    wsUrl: string;
    password?: string;
    requestTimeoutMs: number;
    autoStart: boolean;
    autoRegisterPlugin: boolean;
    deviceIdentityPath: string;
    clientId: string;
    clientMode: string;
    scopes: string[];
  };
};

type Env = Record<string, string | undefined>;

function parseDotEnv(content: string): Env {
  const env: Env = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const separatorIndex = line.indexOf('=');
    if (separatorIndex <= 0) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const rawValue = line.slice(separatorIndex + 1).trim();
    env[key] = rawValue.replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

function findNearestEnvFile(startDirectory: string) {
  let current = startDirectory;
  const root = parse(current).root;

  while (true) {
    const candidate = join(current, '.env');
    if (existsSync(candidate)) {
      return candidate;
    }
    if (current === root) {
      return undefined;
    }
    current = dirname(current);
  }
}

export function loadRuntimeEnv(startDirectory = process.cwd(), processEnv: Env = process.env): Env {
  const envFile = findNearestEnvFile(startDirectory);
  const fileEnv = envFile ? parseDotEnv(readFileSync(envFile, 'utf8')) : {};
  return {
    ...fileEnv,
    ...processEnv,
  };
}

function optionalEnv(env: Env, key: string) {
  const value = env[key]?.trim();
  return value || undefined;
}

function normalizeTimeoutMs(value: string | undefined) {
  const timeoutMs = Number(value ?? 30000);
  return Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30000;
}

function normalizeScopes(value: string | undefined) {
  const raw = value ?? 'operator.read,operator.write,operator.admin';
  return raw
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean);
}

function booleanEnv(env: Env, key: string, defaultValue: boolean) {
  const value = optionalEnv(env, key);
  if (value === undefined) {
    return defaultValue;
  }
  return !['0', 'false', 'no', 'off'].includes(value.toLowerCase());
}

export function loadConfig(env: Env = loadRuntimeEnv()): AppConfig {
  const wsUrl = optionalEnv(env, 'OPENCLAW_WS_URL') ?? 'ws://127.0.0.1:18789';
  const password = optionalEnv(env, 'OPENCLAW_PASSWORD');
  const autoRegisterPlugin = optionalEnv(env, 'OPENCLAW_AUTO_REGISTER_PLUGIN') !== 'false';

  return {
    serviceToken: optionalEnv(env, 'XUANZHI_API_TOKEN') ?? 'dev-token',
    cors: {
      origin: optionalEnv(env, 'XUANZHI_CORS_ORIGIN') ?? '*',
    },
    device: {
      name: optionalEnv(env, 'XUANZHI_DEVICE_NAME') ?? '玄知服务器',
      id: optionalEnv(env, 'XUANZHI_DEVICE_ID') ?? 'local-dev',
      version: optionalEnv(env, 'XUANZHI_VERSION') ?? '0.1.0',
      publicBaseUrl: optionalEnv(env, 'XUANZHI_PUBLIC_BASE_URL') ?? '',
      deploymentMode: optionalEnv(env, 'XUANZHI_DEPLOYMENT_MODE') ?? 'local',
    },
    modelProvider: {
      type: optionalEnv(env, 'XUANZHI_MODEL_PROVIDER_TYPE') ?? 'openai-compatible',
      baseUrl: optionalEnv(env, 'XUANZHI_MODEL_BASE_URL') ?? 'http://127.0.0.1:8000/v1',
      model: optionalEnv(env, 'XUANZHI_MODEL_NAME') ?? 'Qwen3.6-35B-A3B-NVFP4',
    },
    features: {
      pwa: booleanEnv(env, 'XUANZHI_FEATURE_PWA', true),
      desktopShell: booleanEnv(env, 'XUANZHI_FEATURE_DESKTOP_SHELL', true),
      runtimeContainers: booleanEnv(env, 'XUANZHI_RUNTIME_CONTAINERS', false),
    },
    runtime: {
      defaultType: optionalEnv(env, 'XUANZHI_RUNTIME_DEFAULT') === 'sidecar' ? 'sidecar' : 'legacy-openclaw',
      sidecarUrl: optionalEnv(env, 'XUANZHI_AGENT_SIDECAR_URL'),
      sidecarRequestTimeoutMs: normalizeTimeoutMs(optionalEnv(env, 'XUANZHI_SIDECAR_REQUEST_TIMEOUT')),
      provisionOnRegister: booleanEnv(env, 'XUANZHI_AGENT_PROVISION_ON_REGISTER', false),
      startProvisionedContainers: booleanEnv(env, 'XUANZHI_AGENT_START_ON_REGISTER', true),
    },
    openclaw: {
      wsUrl,
      password,
      requestTimeoutMs: normalizeTimeoutMs(optionalEnv(env, 'OPENCLAW_REQUEST_TIMEOUT')),
      autoStart: booleanEnv(env, 'OPENCLAW_AUTO_START', true),
      autoRegisterPlugin,
      deviceIdentityPath: optionalEnv(env, 'OPENCLAW_DEVICE_IDENTITY_PATH') ?? '.openclaw-device.json',
      clientId: optionalEnv(env, 'OPENCLAW_CLIENT_ID') ?? 'gateway-client',
      clientMode: optionalEnv(env, 'OPENCLAW_CLIENT_MODE') ?? 'backend',
      scopes: normalizeScopes(optionalEnv(env, 'OPENCLAW_SCOPES')),
    },
  };
}
