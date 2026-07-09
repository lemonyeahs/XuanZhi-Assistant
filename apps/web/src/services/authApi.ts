import { authFetch } from './apiClient';

import type { Agent, LoginResponse, User } from '../types/protocol';

export function login(input: { username: string; password: string }) {
  return authFetch<LoginResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function register(input: { username: string; name?: string; password: string }) {
  return authFetch<LoginResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function me() {
  return authFetch<{ user: User; agent?: Agent }>('/api/auth/me');
}

export function logout() {
  return authFetch<void>('/api/auth/logout', {
    method: 'POST',
  });
}

export function changePassword(input: { currentPassword: string; nextPassword: string }) {
  return authFetch<User>('/api/auth/password', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function gatewayStatus() {
  return authFetch<{ status: string; health: string; lastError: string | null }>('/api/gateway/status');
}

export function deviceInfo() {
  return authFetch<{
    runtime: {
      mode: 'legacy-openclaw' | 'sidecar';
      sidecarUrl: string | null;
    };
    gateway: {
      enabled: boolean;
      url: string | null;
    };
  }>('/api/device/info');
}
