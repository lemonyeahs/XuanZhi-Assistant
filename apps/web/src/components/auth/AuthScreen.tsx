import { useState } from 'react';
import type { FormEvent } from 'react';

import { Alert, Button, Input, toast } from '../ui';
import { Icon } from '../ui/icons';
import { BrandLockup } from '../brand/BrandLockup';
import { ProductLogo } from './ProductLogo';
import { ServerConnectionPanel } from './ServerConnectionPanel';
import type { AuthMode } from '../../types/chat';

type GatewayState = {
  status: 'checking' | 'online' | 'offline';
  detail?: string;
};

type AuthScreenProps = {
  gatewayState?: GatewayState;
  loading?: boolean;
  onCheckGateway?: () => Promise<void>;
  onLogin: (values: { username: string; password: string }) => Promise<void>;
  onRegister: (values: { username: string; name?: string; password: string }) => Promise<void>;
};

const initialForm = {
  confirmPassword: '',
  displayName: '',
  password: '',
  username: '',
};

export function AuthScreen({ gatewayState, loading, onCheckGateway, onLogin, onRegister }: AuthScreenProps) {
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [formValues, setFormValues] = useState(initialForm);
  const [serverSettingsOpen, setServerSettingsOpen] = useState(false);

  const switchAuthMode = (nextMode: AuthMode) => {
    if (nextMode === authMode) return;
    setFormValues((current) => ({
      ...initialForm,
      username: current.username,
    }));
    setAuthMode(nextMode);
  };

  const updateField = (field: keyof typeof formValues, value: string) => {
    setFormValues((current) => ({ ...current, [field]: value }));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const username = formValues.username.trim();
    if (!username) {
      toast.error('请输入用户名');
      return;
    }

    if (authMode === 'register') {
      if (formValues.password !== formValues.confirmPassword) {
        toast.error('两次输入的密码不一致');
        return;
      }
      void onRegister({
        username,
        name: formValues.displayName.trim() || username,
        password: formValues.password,
      });
      return;
    }

    void onLogin({
      username,
      password: formValues.password,
    });
  };

  const gatewayStatus = gatewayState?.status ?? 'checking';

  return (
    <main className={`auth-shell auth-mode-${authMode}`}>
      <section className="auth-layout">
        <div className="auth-visual">
          <ProductLogo />
          <div className="auth-intro">
            <h2>玄知一体机</h2>
            <p>登录后直接进入自己的 Agent 主会话。</p>
          </div>
        </div>

        <section className="auth-card" aria-label={authMode === 'login' ? '登录' : '注册'}>
          <BrandLockup className="auth-brand" />

          <div className={`auth-gateway auth-gateway-${gatewayStatus}`}>
            <span className="auth-gateway-dot" aria-hidden="true" />
            <span>
              {gatewayStatus === 'online'
                ? '一体机 Runtime 已就绪'
                : gatewayStatus === 'offline'
                  ? '一体机 Runtime 暂不可用'
                  : '正在检查一体机 Runtime'}
            </span>
            {onCheckGateway ? (
              <Button type="text" className="auth-gateway-retry" onClick={() => void onCheckGateway()}>
                检查
              </Button>
            ) : null}
          </div>

          {gatewayStatus === 'offline' ? (
            <Alert
              type="warning"
              message="登录前需要先启动玄知服务"
              description={gatewayState?.detail ?? '请确认一体机 8080 入口和 Runtime 服务已经启动。'}
            />
          ) : null}

          <div className="auth-copy">
            <h1>{authMode === 'login' ? '进入玄知' : '创建账号'}</h1>
            <p>
              {authMode === 'login'
                ? '使用用户名和密码登录，系统会自动打开你的专属 Agent。'
                : '注册后会创建你的专属 Agent，首次进入时完成配置。'}
            </p>
          </div>

          <div
            className={`auth-switch ${authMode === 'register' ? 'is-register' : ''}`}
            role="tablist"
            aria-label="切换登录和注册"
          >
            <Button
              type="text"
              role="tab"
              aria-selected={authMode === 'login'}
              className={`auth-switch-button ${authMode === 'login' ? 'is-active' : ''}`}
              onClick={() => switchAuthMode('login')}
            >
              登录
            </Button>
            <Button
              type="text"
              role="tab"
              aria-selected={authMode === 'register'}
              className={`auth-switch-button ${authMode === 'register' ? 'is-active' : ''}`}
              onClick={() => switchAuthMode('register')}
            >
              新用户
            </Button>
          </div>

          <form className="auth-form" onSubmit={submit}>
            <label className="auth-field">
              <span>用户名</span>
              <Input
                prefix={<Icon name="user" />}
                placeholder="例如 main、alice、研发一组"
                autoComplete="username"
                required
                value={formValues.username}
                onChange={(event) => updateField('username', event.target.value)}
              />
            </label>

            <div
              className={`auth-extra-field ${authMode === 'register' ? 'is-visible' : ''}`}
              aria-hidden={authMode !== 'register'}
            >
              <label className="auth-field">
                <span>显示名称</span>
                <Input
                  prefix={<Icon name="user" />}
                  placeholder="留空则使用用户名"
                  autoComplete="name"
                  disabled={authMode !== 'register'}
                  value={formValues.displayName}
                  onChange={(event) => updateField('displayName', event.target.value)}
                />
              </label>
            </div>

            <label className="auth-field">
              <span>密码</span>
              <Input.Password
                prefix={<Icon name="lock" />}
                placeholder="请输入密码"
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                required
                value={formValues.password}
                onChange={(event) => updateField('password', event.target.value)}
              />
            </label>

            <div
              className={`auth-extra-field ${authMode === 'register' ? 'is-visible' : ''}`}
              aria-hidden={authMode !== 'register'}
            >
              <label className="auth-field">
                <span>确认密码</span>
                <Input.Password
                  prefix={<Icon name="lock" />}
                  placeholder="请再次输入密码"
                  autoComplete="new-password"
                  disabled={authMode !== 'register'}
                  required={authMode === 'register'}
                  value={formValues.confirmPassword}
                  onChange={(event) => updateField('confirmPassword', event.target.value)}
                />
              </label>
            </div>

            <div className="auth-options">
              <Button
                type="text"
                className="auth-server-toggle"
                onClick={() => setServerSettingsOpen((current) => !current)}
              >
                {serverSettingsOpen ? '收起服务器设置' : '服务器设置'}
              </Button>
              {authMode === 'login' ? (
                <Button type="link" className="auth-link">
                  联系管理员
                </Button>
              ) : null}
            </div>

            <Button type="primary" htmlType="submit" size="large" block className="auth-submit" loading={loading}>
              {authMode === 'login' ? '登录并进入工作台' : '注册并进入首次配置'}
            </Button>
          </form>

          {serverSettingsOpen ? (
            <ServerConnectionPanel onConnected={onCheckGateway} />
          ) : null}
        </section>
      </section>
    </main>
  );
}
