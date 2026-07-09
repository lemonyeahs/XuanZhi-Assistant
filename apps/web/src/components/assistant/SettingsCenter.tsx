import { useEffect, useState, type ReactNode } from 'react';

import { getAgentModelConfig, updateAgentModelConfig } from '../../services/agentApi';
import * as authApi from '../../services/authApi';
import type { AgentModelConfig, User } from '../../types/protocol';
import { AgentProfilePanel } from './AgentProfilePanel';
import { ModelSelector, type EditableModelConfig } from './ModelSelector';
import { Avatar, Button, Input, Text, toast } from '../ui';
import { Icon } from '../ui/icons';

type SettingsKey = 'account' | 'model' | 'agent-profile' | 'privacy';

const settingsItems: Array<{ key: SettingsKey; label: string; icon: ReactNode }> = [
  { key: 'account', label: '账号', icon: <Icon name="user" /> },
  { key: 'model', label: '模型', icon: <Icon name="experiment" /> },
  { key: 'agent-profile', label: '智能体', icon: <Icon name="tool" /> },
  { key: 'privacy', label: '安全', icon: <Icon name="lock" /> },
];

function ModelSettingsPanel({ activeAgentId }: { activeAgentId: string }) {
  const [config, setConfig] = useState<AgentModelConfig>();
  const [draft, setDraft] = useState<EditableModelConfig>({
    provider: 'openai-compatible',
    baseUrl: '',
    model: '',
    apiKey: '',
    modelVerified: false,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void getAgentModelConfig(activeAgentId)
      .then((next) => {
        if (cancelled) return;
        setConfig(next);
        setDraft({
          provider: next.provider,
          baseUrl: next.baseUrl,
          model: next.model,
          apiKey: '',
          modelVerified: Boolean(next.model),
        });
      })
      .catch((error) => {
        if (!cancelled) toast.error(error instanceof Error ? error.message : '加载模型配置失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeAgentId]);

  async function save() {
    setSaving(true);
    try {
      const next = await updateAgentModelConfig(activeAgentId, {
        provider: draft.provider,
        baseUrl: draft.baseUrl,
        model: draft.model,
        apiKey: draft.apiKey.trim() || undefined,
      });
      setConfig(next);
      setDraft((current) => ({ ...current, apiKey: '' }));
      toast.warning('模型配置已保存');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存模型配置失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="model-settings-panel" aria-busy={loading}>
      <ModelSelector value={draft} currentConfig={config} onChange={setDraft} />
      <div className="model-form-footer">
        <Text type="secondary">
          API Key 只写入当前 Agent 容器的 OpenClaw 配置，界面不会回显明文。
        </Text>
        <Button type="primary" loading={saving} disabled={!draft.baseUrl.trim() || !draft.model.trim() || !draft.modelVerified} onClick={() => void save()}>
          保存模型配置
        </Button>
      </div>
    </div>
  );
}

function AccountPanel({ currentUser, onLogout }: { currentUser: User; onLogout: () => void }) {
  const roleLabel = currentUser.role === 'admin' ? '管理员' : '普通用户';
  const createdAt = currentUser.createdAt ? new Date(currentUser.createdAt).toLocaleDateString('zh-CN') : '未记录';
  const accessScope = currentUser.role === 'admin' ? '平台管理与个人工作台' : '个人工作台';
  const [accountView, setAccountView] = useState<'overview' | 'password'>('overview');
  const [passwordDraft, setPasswordDraft] = useState({
    currentPassword: '',
    nextPassword: '',
    confirmPassword: '',
  });
  const [passwordSaving, setPasswordSaving] = useState(false);

  const updatePasswordDraft = (field: keyof typeof passwordDraft, value: string) => {
    setPasswordDraft((current) => ({ ...current, [field]: value }));
  };

  const changePassword = async () => {
    if (!passwordDraft.currentPassword || !passwordDraft.nextPassword) {
      toast.error('请填写当前密码和新密码');
      return;
    }
    if (passwordDraft.nextPassword !== passwordDraft.confirmPassword) {
      toast.error('两次输入的新密码不一致');
      return;
    }
    setPasswordSaving(true);
    try {
      await authApi.changePassword({
        currentPassword: passwordDraft.currentPassword,
        nextPassword: passwordDraft.nextPassword,
      });
      setPasswordDraft({ currentPassword: '', nextPassword: '', confirmPassword: '' });
      toast.warning('密码已更新');
      setAccountView('overview');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '修改密码失败');
    } finally {
      setPasswordSaving(false);
    }
  };

  if (accountView === 'password') {
    return (
      <div className="account-settings-panel">
        <button className="settings-account-back" type="button" onClick={() => setAccountView('overview')}>
          <Icon name="arrow-left" />
          返回账号
        </button>

        <section className="settings-account-detail">
          <div className="settings-account-detail-heading">
            <span className="settings-status-icon">
              <Icon name="lock" />
            </span>
            <span>
              <Text strong>修改密码</Text>
              <Text type="secondary">验证当前密码后保存，新密码会在下一次登录时生效。</Text>
            </span>
          </div>

          <div className="settings-password-form">
            <label className="settings-field">
              <span>当前密码</span>
              <Input.Password
                value={passwordDraft.currentPassword}
                onChange={(event) => updatePasswordDraft('currentPassword', event.target.value)}
              />
            </label>
            <label className="settings-field">
              <span>新密码</span>
              <Input.Password
                value={passwordDraft.nextPassword}
                onChange={(event) => updatePasswordDraft('nextPassword', event.target.value)}
              />
            </label>
            <label className="settings-field">
              <span>确认新密码</span>
              <Input.Password
                value={passwordDraft.confirmPassword}
                onChange={(event) => updatePasswordDraft('confirmPassword', event.target.value)}
              />
            </label>
          </div>

          <div className="settings-password-hint">
            <Icon name="check-circle" />
            <Text type="secondary">建议使用不少于 6 位的密码，并避免与其他服务共用。</Text>
          </div>

          <div className="settings-detail-actions">
            <Button type="default" onClick={() => setAccountView('overview')}>
              取消
            </Button>
            <Button
              type="primary"
              loading={passwordSaving}
              disabled={!passwordDraft.currentPassword || !passwordDraft.nextPassword || !passwordDraft.confirmPassword}
              onClick={() => void changePassword()}
            >
              保存新密码
            </Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="account-settings-panel">
      <section className="settings-account-hero">
        <Avatar size={54} icon={<Icon name="user" />} />
        <div className="settings-account-identity">
          <span>
            <Text strong>{currentUser.name || currentUser.username}</Text>
            <span className="settings-role-pill">{roleLabel}</span>
          </span>
          <Text type="secondary">@{currentUser.username}</Text>
        </div>
        <Button type="default" className="settings-logout-button" onClick={onLogout}>
          <Icon name="log-out" />
          退出账号
        </Button>
      </section>

      <section className="settings-account-status" aria-label="账号概览">
        <div>
          <span className="settings-status-icon is-online">
            <Icon name="check-circle" />
          </span>
          <span>
            <Text strong>工作台已连接</Text>
            <Text type="secondary">当前浏览器会话正在访问玄知工作台。</Text>
          </span>
        </div>
        <div>
          <span className="settings-status-icon">
            <Icon name="lock" />
          </span>
          <span>
            <Text strong>权限范围</Text>
            <Text type="secondary">{accessScope}</Text>
          </span>
        </div>
      </section>

      <section className="settings-account-insights">
        <div>
          <Text type="secondary">身份类型</Text>
          <Text strong>{roleLabel}</Text>
        </div>
        <div>
          <Text type="secondary">加入时间</Text>
          <Text strong>{createdAt}</Text>
        </div>
        <div>
          <Text type="secondary">安全策略</Text>
          <Text strong>后端校验</Text>
        </div>
      </section>

      <section className="settings-card settings-account-actions">
        <button className="settings-account-action-row" type="button" onClick={() => setAccountView('password')}>
          <span className="settings-status-icon">
            <Icon name="lock" />
          </span>
          <span className="settings-row-copy">
            <Text strong>修改密码</Text>
            <Text type="secondary">进入二级页面验证当前密码并更新登录凭据。</Text>
          </span>
          <Icon name="arrow-right" />
        </button>
        <div className="settings-account-action-row is-readonly">
          <span className="settings-status-icon">
            <Icon name="clock" />
          </span>
          <span className="settings-row-copy">
            <Text strong>当前会话</Text>
            <Text type="secondary">此浏览器正在使用当前账号访问工作台。</Text>
          </span>
          <span className="settings-user-badge">活跃</span>
        </div>
        <div className="settings-account-action-row is-readonly">
          <span className="settings-status-icon">
            <Icon name="user" />
          </span>
          <span className="settings-row-copy">
            <Text strong>账号资料</Text>
            <Text type="secondary">工作台身份和权限由账号系统维护。</Text>
          </span>
          <span className="settings-user-badge">已同步</span>
        </div>
      </section>
    </div>
  );
}

function PrivacyPanel() {
  return (
    <div className="settings-switch-list">
      {[
        ['凭据隔离', '模型 API Key 写入当前 Agent 容器配置，不在前端回显。'],
        ['容器边界', '每个用户的模型、技能和工作区跟随自己的 Agent 容器。'],
        ['发送确认', '邮箱等高风险工具后续会要求用户确认后再执行。'],
      ].map(([title, description]) => (
        <div className="settings-switch-row" key={title}>
          <span>
            <Text strong>{title}</Text>
            <Text type="secondary">{description}</Text>
          </span>
          <span className="settings-user-badge">
            <Icon name="check-circle" />
            已启用
          </span>
        </div>
      ))}
    </div>
  );
}

export function SettingsCenter({
  activeAgentId,
  currentUser,
  onLogout,
}: {
  activeAgentId: string;
  currentUser: User;
  onLogout: () => void;
}) {
  const [activeSetting, setActiveSetting] = useState<SettingsKey>('account');
  const activeLabel = settingsItems.find((item) => item.key === activeSetting)?.label ?? '设置';

  return (
    <div className="settings-shell">
      <aside className="settings-sidebar">
        <Text className="settings-title" strong>设置</Text>
        <div className="settings-menu">
          {settingsItems.map((item) => (
            <button
              className={activeSetting === item.key ? 'settings-menu-item is-active' : 'settings-menu-item'}
              key={item.key}
              type="button"
              onClick={() => setActiveSetting(item.key)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </aside>
      <section className="settings-content">
        <div className="settings-content-header">
          <Text strong>{activeLabel}</Text>
        </div>
        {activeSetting === 'account' ? (
          <AccountPanel currentUser={currentUser} onLogout={onLogout} />
        ) : activeSetting === 'model' ? (
          <ModelSettingsPanel activeAgentId={activeAgentId} />
        ) : activeSetting === 'agent-profile' ? (
          <AgentProfilePanel currentUserId={currentUser.id} isAdmin={currentUser.role === 'admin'} />
        ) : (
          <PrivacyPanel />
        )}
      </section>
    </div>
  );
}
