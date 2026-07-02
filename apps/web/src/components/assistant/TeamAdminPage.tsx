import { useEffect, useMemo, useState } from 'react';

import * as adminApi from '../../services/adminApi';
import type { Agent, User } from '../../types/protocol';
import { Button, Text, toast } from '../ui';
import { Icon } from '../ui/icons';

type TeamAdminPageProps = {
  currentUser: User;
};

type RuntimeRow = adminApi.AdminRuntimeAgent & {
  user?: User;
  state: {
    label: string;
    tone: 'running' | 'idle' | 'offline' | 'error';
  };
};

function statusLabel(status: Agent['status']) {
  if (status === 'running') return '运行中';
  if (status === 'idle') return '空闲';
  if (status === 'error') return '异常';
  return '离线';
}

function roleLabel(role: User['role']) {
  return role === 'admin' ? '管理员' : '普通用户';
}

function formatMemory(bytes?: number) {
  if (!bytes) return '未限制';
  return `${(bytes / 1024 / 1024 / 1024).toFixed(bytes >= 1024 ** 3 ? 1 : 2)} GiB`;
}

function formatCpu(nanoCpus?: number) {
  if (!nanoCpus) return '未限制';
  return `${nanoCpus / 1_000_000_000} 核`;
}

function shortId(value?: string | null) {
  if (!value) return '-';
  return value.length > 22 ? `${value.slice(0, 12)}...${value.slice(-6)}` : value;
}

function runtimeState(row: adminApi.AdminRuntimeAgent): RuntimeRow['state'] {
  if (!row.container.exists) return { label: '未创建容器', tone: 'offline' };
  if (!row.container.running) return { label: '容器已停止', tone: 'offline' };
  if (row.sidecar?.ok) return { label: '运行可用', tone: 'running' };
  if (row.container.health === 'healthy') return { label: '容器健康', tone: 'idle' };
  if (row.container.health) return { label: row.container.health, tone: 'error' };
  return { label: '运行中待检查', tone: 'idle' };
}

function userAgentCount(agents: Agent[], userId: string) {
  return agents.filter((agent) => agent.userId === userId).length;
}

export function TeamAdminPage({ currentUser }: TeamAdminPageProps) {
  const [summary, setSummary] = useState<adminApi.AdminSummary>();
  const [loading, setLoading] = useState(false);
  const [actionAgentId, setActionAgentId] = useState<string>();
  const [newUser, setNewUser] = useState({ username: '', name: '', password: '', role: 'user' as 'user' | 'admin' });

  const load = async () => {
    setLoading(true);
    try {
      setSummary(await adminApi.getSummary());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载管理控制台失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const rows = useMemo<RuntimeRow[]>(() => {
    if (!summary) return [];
    return summary.runtimeAgents.map((row) => ({
      ...row,
      user: row.user ?? summary.users.find((user) => user.id === row.agent.userId),
      state: runtimeState(row),
    }));
  }, [summary]);

  const runAction = async (agentId: string, action: 'prepare' | 'start' | 'stop') => {
    setActionAgentId(agentId);
    try {
      if (action === 'prepare') await adminApi.prepareAgentContainer(agentId);
      if (action === 'start') await adminApi.startAgentContainer(agentId);
      if (action === 'stop') await adminApi.stopAgentContainer(agentId);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '容器操作失败');
    } finally {
      setActionAgentId(undefined);
    }
  };

  const deleteUser = async (user: User) => {
    const confirmed = window.confirm(`确定移除用户「${user.username}」吗？该用户的本地账号、任务和 Agent 记录会从当前平台移除。`);
    if (!confirmed) return;
    setActionAgentId(user.id);
    try {
      await adminApi.deleteUser(user.id);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除用户失败');
    } finally {
      setActionAgentId(undefined);
    }
  };

  const createUser = async () => {
    const username = newUser.username.trim();
    const password = newUser.password.trim();
    if (!username || !password) {
      toast.error('请填写用户名和初始密码');
      return;
    }
    setActionAgentId('new-user');
    try {
      await adminApi.createUser({
        username,
        name: newUser.name.trim() || undefined,
        password,
        role: newUser.role,
      });
      setNewUser({ username: '', name: '', password: '', role: 'user' });
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '创建用户失败');
    } finally {
      setActionAgentId(undefined);
    }
  };

  const resetPassword = async (user: User) => {
    const password = window.prompt(`为用户「${user.username}」设置新密码`);
    if (!password?.trim()) return;
    setActionAgentId(user.id);
    try {
      await adminApi.resetUserPassword(user.id, password);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '重置密码失败');
    } finally {
      setActionAgentId(undefined);
    }
  };

  const users = summary?.users ?? [];
  const agents = summary?.agents ?? [];
  const unboundContainers = summary?.unboundContainers ?? [];
  const docker = summary?.docker;
  const platform = summary?.platform;

  return (
    <section className="team-admin-page">
      <header className="team-admin-hero">
        <div>
          <Text type="secondary">玄知一体机管理控制台</Text>
          <h1>用户、Agent 与 Docker 运行时</h1>
          <p>
            当前登录管理员：{currentUser.username}。用户是平台账号，Docker 容器是用户 Agent 的运行实例，两者在这里分层管理。
          </p>
        </div>
        <div className="team-admin-hero-actions">
          <Button icon={<Icon name="loader" />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        </div>
      </header>

      <div className="team-admin-metrics">
        <div className="team-admin-metric">
          <span>平台用户</span>
          <strong>{users.length}</strong>
          <small>{users.filter((user) => user.role === 'admin').length} 个管理员</small>
        </div>
        <div className="team-admin-metric">
          <span>Agent 实例</span>
          <strong>{agents.length}</strong>
          <small>{rows.length} 条运行时记录</small>
        </div>
        <div className="team-admin-metric">
          <span>Docker 容器</span>
          <strong>{docker?.existingContainers ?? 0}</strong>
          <small>{docker?.runningContainers ?? 0} 个运行中，{unboundContainers.length} 个未绑定</small>
        </div>
        <div className="team-admin-metric">
          <span>健康运行时</span>
          <strong>{docker?.healthyContainers ?? 0}</strong>
          <small>{platform?.runtime.containers ? '容器模式已启用' : '容器模式未启用'}</small>
        </div>
      </div>

      <section className="team-admin-band">
        <div className="team-admin-section-heading">
          <div>
            <Text type="secondary">Docker Runtime</Text>
            <h2>Agent 容器实例</h2>
          </div>
          <span className="team-admin-pill">{docker?.hostId ?? 'local'}</span>
        </div>

        <div className="team-admin-runtime-list" aria-label="Agent 容器运行时列表">
          {rows.map((row) => (
            <article className="team-admin-runtime-row" key={row.agent.id}>
              <div className="team-admin-runtime-main">
                <span className="team-admin-avatar">
                  {(row.user?.username || row.agent.name).slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <div className="team-admin-runtime-title">
                    <strong>{row.agent.profile?.agentName || row.agent.name}</strong>
                    <mark className={`team-admin-status is-${row.state.tone}`}>{row.state.label}</mark>
                  </div>
                  <small>
                    {row.user?.name || row.user?.username || '未知用户'} · {row.user ? roleLabel(row.user.role) : '未知角色'} · {statusLabel(row.agent.status)}
                  </small>
                </div>
              </div>

              <dl className="team-admin-runtime-grid">
                <div>
                  <dt>容器名</dt>
                  <dd title={row.agent.containerName || row.container.containerName}>{shortId(row.agent.containerName || row.container.containerName)}</dd>
                </div>
                <div>
                  <dt>镜像</dt>
                  <dd title={row.container.image}>{row.container.image || row.agent.templateId || '-'}</dd>
                </div>
                <div>
                  <dt>工作卷</dt>
                  <dd title={row.agent.volumeName || undefined}>{shortId(row.agent.volumeName)}</dd>
                </div>
                <div>
                  <dt>资源限制</dt>
                  <dd>{formatCpu(row.container.nanoCpus)} / {formatMemory(row.container.memoryLimitBytes)}</dd>
                </div>
                <div>
                  <dt>模型</dt>
                  <dd title={row.model.baseUrl}>{row.model.name || row.sidecar?.status?.model || '-'}</dd>
                </div>
                <div>
                  <dt>Sidecar</dt>
                  <dd>{row.sidecar?.ok ? '已连接' : row.sidecar?.error || '未配置'}</dd>
                </div>
              </dl>

              <div className="team-admin-runtime-footer">
                <span>Agent: {shortId(row.agent.id)}</span>
                <span>Container: {shortId(row.container.containerId)}</span>
                <span>Workspace: {row.container.mounts?.find((mount) => mount.destination === '/workspace')?.name || row.agent.volumeName || '-'}</span>
              </div>

              <div className="team-admin-runtime-actions">
                <Button
                  disabled={Boolean(actionAgentId)}
                  loading={actionAgentId === row.agent.id}
                  size="small"
                  onClick={() => void runAction(row.agent.id, 'prepare')}
                >
                  准备容器
                </Button>
                <Button
                  disabled={Boolean(actionAgentId) || row.container.running}
                  loading={actionAgentId === row.agent.id}
                  size="small"
                  type="primary"
                  onClick={() => void runAction(row.agent.id, 'start')}
                >
                  启动
                </Button>
                <Button
                  danger
                  disabled={Boolean(actionAgentId) || !row.container.running}
                  loading={actionAgentId === row.agent.id}
                  size="small"
                  onClick={() => void runAction(row.agent.id, 'stop')}
                >
                  停止
                </Button>
              </div>
            </article>
          ))}

          {rows.length === 0 ? (
            <section className="workspace-runtime-state">
              <span className="workspace-runtime-state-icon">
                <Icon name="tool" />
              </span>
              <div>
                <h2>还没有 Agent 容器</h2>
                <p>用户完成 Agent 初始化后，这里会显示对应容器、卷、健康状态和模型配置。</p>
              </div>
            </section>
          ) : null}
        </div>
      </section>

      {unboundContainers.length > 0 ? (
        <section className="team-admin-band is-warning">
          <div className="team-admin-section-heading">
            <div>
              <Text type="secondary">Docker Orphans</Text>
              <h2>未绑定的 Agent 容器</h2>
            </div>
            <span className="team-admin-pill">{unboundContainers.filter((container) => container.running).length} running</span>
          </div>
          <div className="team-admin-orphan-list">
            {unboundContainers.map((container) => (
              <article className="team-admin-orphan-row" key={container.containerName}>
                <span className="team-admin-avatar">?</span>
                <div>
                  <strong>{container.containerName}</strong>
                  <small>
                    {container.running ? '运行中' : '已停止'} · {container.health || '无健康状态'} · {container.image || '未知镜像'}
                  </small>
                </div>
                <span className="team-admin-status is-error">未绑定</span>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <div className="team-admin-two-column">
        <section className="team-admin-band">
          <div className="team-admin-section-heading">
            <div>
              <Text type="secondary">Accounts</Text>
              <h2>平台用户</h2>
            </div>
          </div>
          <div className="team-admin-create-user">
            <input
              aria-label="用户名"
              placeholder="用户名"
              value={newUser.username}
              onChange={(event) => setNewUser((current) => ({ ...current, username: event.target.value }))}
            />
            <input
              aria-label="显示名称"
              placeholder="显示名称"
              value={newUser.name}
              onChange={(event) => setNewUser((current) => ({ ...current, name: event.target.value }))}
            />
            <input
              aria-label="初始密码"
              placeholder="初始密码"
              type="password"
              value={newUser.password}
              onChange={(event) => setNewUser((current) => ({ ...current, password: event.target.value }))}
            />
            <select
              aria-label="用户角色"
              value={newUser.role}
              onChange={(event) => setNewUser((current) => ({ ...current, role: event.target.value === 'admin' ? 'admin' : 'user' }))}
            >
              <option value="user">普通用户</option>
              <option value="admin">管理员</option>
            </select>
            <Button loading={actionAgentId === 'new-user'} size="small" type="primary" onClick={() => void createUser()}>
              新建
            </Button>
          </div>
          <div className="team-admin-user-list">
            {users.map((user) => (
              <article className="team-admin-user-row" key={user.id}>
                <span className="team-admin-avatar is-user">{user.username.slice(0, 1).toUpperCase()}</span>
                <div>
                  <strong>{user.name || user.username}</strong>
                  <small>{user.username} · {roleLabel(user.role)} · {userAgentCount(agents, user.id)} 个 Agent</small>
                </div>
                <span className={`team-admin-status ${user.role === 'admin' ? 'is-idle' : 'is-offline'}`}>
                  {user.role === 'admin' ? 'Admin' : 'User'}
                </span>
                <Button
                  disabled={Boolean(actionAgentId)}
                  loading={actionAgentId === user.id}
                  size="small"
                  onClick={() => void resetPassword(user)}
                >
                  重置密码
                </Button>
                <Button
                  danger
                  disabled={user.id === currentUser.id || Boolean(actionAgentId)}
                  loading={actionAgentId === user.id}
                  size="small"
                  onClick={() => void deleteUser(user)}
                >
                  移除
                </Button>
              </article>
            ))}
          </div>
        </section>

        <section className="team-admin-band">
          <div className="team-admin-section-heading">
            <div>
              <Text type="secondary">Platform</Text>
              <h2>运行配置</h2>
            </div>
          </div>
          <dl className="team-admin-config-list">
            <div>
              <dt>访问入口</dt>
              <dd>{platform?.device.publicBaseUrl || '-'}</dd>
            </div>
            <div>
              <dt>运行模式</dt>
              <dd>{platform?.runtime.mode || '-'}</dd>
            </div>
            <div>
              <dt>注册时创建容器</dt>
              <dd>{platform?.runtime.provisionOnRegister ? '开启' : '关闭'}</dd>
            </div>
            <div>
              <dt>模型</dt>
              <dd>{platform?.model.model || '-'}</dd>
            </div>
            <div>
              <dt>模型地址</dt>
              <dd>{platform?.model.baseUrl || '-'}</dd>
            </div>
          </dl>
        </section>
      </div>
    </section>
  );
}
