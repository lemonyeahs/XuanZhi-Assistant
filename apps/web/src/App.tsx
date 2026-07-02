import { useCallback, useEffect, useState } from 'react';
import zhCNX from '@ant-design/x/locale/zh_CN';
import { XProvider } from '@ant-design/x';

import { AssistantShell } from './components/assistant/AssistantShell';
import { AuthScreen } from './components/auth/AuthScreen';
import { Spinner, Toaster, toast } from './components/ui';
import * as authApi from './services/authApi';
import { clearAuthToken, getAuthToken, persistLogin } from './stores/authStore';
import type { Agent, User } from './types/protocol';

const setupFlagPrefix = 'xuanzhi.agentSetup.pending.';

function markPendingAgentSetup(userId: string) {
  window.localStorage.setItem(`${setupFlagPrefix}${userId}`, '1');
}

function App() {
  const [currentUser, setCurrentUser] = useState<User>();
  const [currentAgent, setCurrentAgent] = useState<Agent>();
  const [token, setToken] = useState(() => getAuthToken() ?? '');
  const [checkingSession, setCheckingSession] = useState(Boolean(token));
  const [authLoading, setAuthLoading] = useState(false);
  const [gatewayState, setGatewayState] = useState<{
    status: 'checking' | 'online' | 'offline';
    detail?: string;
  }>({ status: 'checking' });

  const checkGateway = useCallback(async () => {
    setGatewayState({ status: 'checking' });
    try {
      const device = await authApi.deviceInfo();
      setGatewayState({
        status: device.runtime.mode === 'sidecar' || device.gateway.enabled ? 'online' : 'offline',
        detail: `runtime: ${device.runtime.mode}`,
      });
    } catch (error) {
      setGatewayState({
        status: 'offline',
        detail: error instanceof Error ? error.message : '玄知后端暂时不可用',
      });
    }
  }, []);

  useEffect(() => {
    void checkGateway();
  }, [checkGateway]);

  useEffect(() => {
    const handleApiBaseUrlChanged = () => {
      void checkGateway();
    };
    window.addEventListener('xuanzhi:api-base-url-changed', handleApiBaseUrlChanged);
    return () => window.removeEventListener('xuanzhi:api-base-url-changed', handleApiBaseUrlChanged);
  }, [checkGateway]);

  useEffect(() => {
    if (!token) {
      return;
    }

    let cancelled = false;
    authApi
      .me()
      .then(({ user, agent }) => {
        if (!cancelled) {
          setCurrentUser(user);
          setCurrentAgent(agent);
        }
      })
      .catch(() => {
        clearAuthToken();
        if (!cancelled) {
          setToken('');
          setCurrentUser(undefined);
          setCurrentAgent(undefined);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCheckingSession(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const login = useCallback(async (values: { username: string; password: string }) => {
    setAuthLoading(true);
    try {
      const response = await authApi.login(values);
      persistLogin(response);
      setToken(response.token);
      setCurrentUser(response.user);
      setCurrentAgent(response.agent);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '登录失败');
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const register = useCallback(async (values: { username: string; name?: string; password: string }) => {
    setAuthLoading(true);
    try {
      const response = await authApi.register(values);
      persistLogin(response);
      markPendingAgentSetup(response.user.id);
      setToken(response.token);
      setCurrentUser(response.user);
      setCurrentAgent(response.agent);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '注册失败');
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Local cleanup still runs if the token is already invalid.
    }
    clearAuthToken();
    setToken('');
    setCurrentUser(undefined);
    setCurrentAgent(undefined);
  }, []);

  return (
    <XProvider
      locale={zhCNX}
      theme={{
        token: {
          colorPrimary: '#2563eb',
          borderRadius: 10,
          fontFamily:
            'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        },
      }}
    >
      {checkingSession ? (
        <main className="app-loading">
          <Spinner size="large" />
        </main>
      ) : currentUser && token ? (
        <AssistantShell
          key={`${currentUser.id}:${token}`}
          currentUser={currentUser}
          initialAgent={currentAgent}
          token={token}
          onLogout={logout}
        />
      ) : (
        <AuthScreen
          gatewayState={gatewayState}
          loading={authLoading}
          onCheckGateway={checkGateway}
          onLogin={login}
          onRegister={register}
        />
      )}
      <Toaster />
    </XProvider>
  );
}

export default App;
