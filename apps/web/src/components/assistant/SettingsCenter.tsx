import { useEffect, useState, type ReactNode } from 'react';

import { getAgentModelConfig, updateAgentModelConfig } from '../../services/agentApi';
import type { AgentModelConfig, User } from '../../types/protocol';
import { AgentProfilePanel } from './AgentProfilePanel';
import { ModelSelector, type EditableModelConfig } from './ModelSelector';
import { Avatar, Button, Text, toast } from '../ui';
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
  return (
    <div className="settings-card">
      <div className="settings-row">
        <Text strong>头像</Text>
        <Avatar size={42} icon={<Icon name="user" />} />
      </div>
      <div className="settings-row">
        <Text strong>用户名</Text>
        <span className="settings-user-badge">
          <Icon name="check-circle" />
          {currentUser.name}
        </span>
      </div>
      <div className="settings-row">
        <Text strong>角色</Text>
        <span className="settings-user-badge">{currentUser.role === 'admin' ? '管理员' : '普通用户'}</span>
      </div>
      <Button type="text" className="settings-logout-button" onClick={onLogout}>
        退出当前账号
      </Button>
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
  const [activeSetting, setActiveSetting] = useState<SettingsKey>('model');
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
