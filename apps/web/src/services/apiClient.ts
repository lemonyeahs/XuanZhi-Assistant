import { getAuthToken } from '../stores/authStore';

type RuntimeConfig = {
  apiBaseUrl?: string;
};

export type DeviceInfo = {
  name: string;
  deviceId: string;
  version: string;
  apiBaseUrl: string;
  deploymentMode: string;
  features: {
    pwa: boolean;
    desktopShell: boolean;
    runtimeContainers: boolean;
  };
  modelProvider: {
    type: string;
    baseUrl: string;
    model: string;
  };
  runtime: {
    mode: 'legacy-openclaw' | 'sidecar';
    containers: boolean;
    sidecarUrl: string | null;
    sidecarRequestTimeoutMs: number;
  };
  gateway: {
    type: string;
    enabled: boolean;
    url: string | null;
  };
};

declare global {
  interface Window {
    __XUANZHI_RUNTIME_CONFIG__?: RuntimeConfig;
  }
}

let runtimeConfigPromise: Promise<RuntimeConfig> | undefined;

// 留空时走 Vite dev proxy 或同源部署；配置 VITE_API_BASE_URL 后可指向独立 API 服务。
const buildTimeApiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? '';
const apiBaseUrlStorageKey = 'xuanzhi.connection.apiBaseUrl';

function normalizeApiBaseUrl(value: unknown) {
  return typeof value === 'string' ? value.replace(/\/+$/, '') : '';
}

function getInjectedApiBaseUrl() {
  return normalizeApiBaseUrl(window.__XUANZHI_RUNTIME_CONFIG__?.apiBaseUrl);
}

export function getStoredApiBaseUrl() {
  return normalizeApiBaseUrl(window.localStorage.getItem(apiBaseUrlStorageKey));
}

export function setStoredApiBaseUrl(value: string) {
  const normalized = normalizeApiBaseUrl(value);
  if (normalized) {
    window.localStorage.setItem(apiBaseUrlStorageKey, normalized);
  } else {
    window.localStorage.removeItem(apiBaseUrlStorageKey);
  }
  runtimeConfigPromise = undefined;
  window.dispatchEvent(new CustomEvent('xuanzhi:api-base-url-changed'));
}

async function loadRuntimeConfig() {
  if (!runtimeConfigPromise) {
    runtimeConfigPromise = fetch('/runtime-config.json', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() as Promise<RuntimeConfig> : {}))
      .catch(() => ({}));
  }
  return runtimeConfigPromise;
}

export async function resolveApiBaseUrl() {
  const injected = getInjectedApiBaseUrl();
  if (injected) {
    return injected;
  }

  const stored = getStoredApiBaseUrl();
  if (stored) {
    return stored;
  }

  const runtimeConfig = await loadRuntimeConfig();
  const runtimeApiBaseUrl = normalizeApiBaseUrl(runtimeConfig.apiBaseUrl);
  if (runtimeApiBaseUrl) {
    return runtimeApiBaseUrl;
  }

  return normalizeApiBaseUrl(buildTimeApiBaseUrl);
}

export function apiUrl(path: string) {
  const injected = getInjectedApiBaseUrl();
  const stored = getStoredApiBaseUrl();
  const baseUrl = injected || stored || normalizeApiBaseUrl(buildTimeApiBaseUrl);
  return `${baseUrl}${path}`;
}

export async function fetchDeviceInfo(baseUrl: string) {
  const normalized = normalizeApiBaseUrl(baseUrl);
  const response = await fetch(`${normalized}/.well-known/xuanzhi-device`, {
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new ApiError('无法读取服务器设备信息', response.status);
  }
  return response.json() as Promise<DeviceInfo>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function parseErrorMessage(text: string, fallback: string) {
  if (!text) return fallback;
  try {
    const data = JSON.parse(text) as { message?: unknown };
    if (typeof data.message === 'string' && data.message.trim()) {
      return data.message;
    }
  } catch {
    // Plain text responses are also valid error payloads.
  }
  return text;
}

export async function authFetch<T>(path: string, init: RequestInit = {}) {
  const token = getAuthToken();
  const headers = new Headers(init.headers);

  if (init.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (token) {
    headers.set('authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    const baseUrl = await resolveApiBaseUrl();
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
    });
  } catch (error) {
    throw new ApiError(
      '玄知后端暂时不可用，请先启动后端服务，或检查 127.0.0.1:3000 是否可访问。',
      0,
    );
  }

  if (!response.ok) {
    const text = await response.text();
    throw new ApiError(parseErrorMessage(text, response.statusText), response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}
