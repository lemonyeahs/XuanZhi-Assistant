import { useEffect, useMemo, useState, type ReactNode } from 'react';

import * as adminApi from '../../services/adminApi';
import type { Agent, User } from '../../types/protocol';
import { Button, Text, toast } from '../ui';
import { Icon } from '../ui/icons';
import type { AdminSectionKey } from './Sidebar';

type TeamAdminPageProps = {
  activeSection: AdminSectionKey;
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

function modelSourceLabel(source?: adminApi.AdminRuntimeAgent['model']['source']) {
  if (source === 'runtime') return '运行时';
  if (source === 'agent') return 'Agent 配置';
  return '平台默认';
}

function userAgentCount(agents: Agent[], userId: string) {
  return agents.filter((agent) => agent.userId === userId).length;
}

function Metric({ label, value, detail }: { label: string; value: string | number; detail: string }) {
  return (
    <div className="team-admin-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

function SectionHeading({
  eyebrow,
  title,
  action,
}: {
  eyebrow: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="team-admin-section-heading">
      <div>
        <Text type="secondary">{eyebrow}</Text>
        <h2>{title}</h2>
      </div>
      {action}
    </div>
  );
}

export function TeamAdminPage({ activeSection, currentUser }: TeamAdminPageProps) {
  const [summary, setSummary] = useState<adminApi.AdminSummary>();
  const [loading, setLoading] = useState(false);
  const [actionAgentId, setActionAgentId] = useState<string>();
  const [orphanAction, setOrphanAction] = useState<string>();
  const [orphanBindTargets, setOrphanBindTargets] = useState<Record<string, string>>({});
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

  const bindOrphanContainer = async (containerName: string) => {
    const agentId = orphanBindTargets[containerName];
    if (!agentId) {
      toast.error('请选择要绑定的 Agent');
      return;
    }
    setOrphanAction(containerName);
    try {
      await adminApi.bindUnboundContainer(containerName, agentId);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '绑定容器失败');
    } finally {
      setOrphanAction(undefined);
    }
  };

  const removeOrphanContainer = async (container: adminApi.AdminSummary['unboundContainers'][number]) => {
    if (container.running) {
      toast.error('运行中的未绑定容器不能直接删除，请先在宿主机确认并停止它');
      return;
    }
    const confirmed = window.confirm(`确定删除未绑定容器「${container.containerName}」吗？这只删除容器本身，不会删除 Docker volume。`);
    if (!confirmed) return;
    setOrphanAction(container.containerName);
    try {
      await adminApi.removeUnboundContainer(container.containerName);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除容器失败');
    } finally {
      setOrphanAction(undefined);
    }
  };

  const users = summary?.users ?? [];
  const agents = summary?.agents ?? [];
  const unboundContainers = summary?.unboundContainers ?? [];
  const docker = summary?.docker;
  const platform = summary?.platform;
  const runningRows = rows.filter((row) => row.container.running);
  const modelEndpoint = platform?.model.baseUrl || '未配置';
  const modelName = platform?.model.model || '未配置';
  const modelReachability = runningRows.some((row) => row.sidecar?.ok || row.model.baseUrl)
    ? '已接入'
    : '待检测';
  const bindableAgents = agents.filter((agent) => !agent.containerName);

  const renderContainers = () => (
    <>
      <div className="team-admin-metrics">
        <Metric label="Agent 容器" value={rows.length} detail={`${runningRows.length} 个运行中`} />
        <Metric label="健康实例" value={rows.filter((row) => row.state.tone === 'running' || row.state.tone === 'idle').length} detail="Sidecar 或 Docker 健康可用" />
        <Metric label="未绑定容器" value={unboundContainers.length} detail="可删除或重新绑定" />
        <Metric label="运行模式" value={platform?.runtime.containers ? '容器' : '非容器'} detail={platform?.runtime.mode || '-'} />
      </div>
      <section className="team-admin-band">
        <SectionHeading
          eyebrow="Docker Runtime"
          title="Agent 容器实例"
          action={<span className="team-admin-pill">{docker?.hostId ?? 'local'}</span>}
        />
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
                  <dd className="team-admin-model-cell" title={row.model.baseUrl}>
                    <span>{row.model.label || row.model.name || row.sidecar?.status?.model || '-'}</span>
                    <small>{modelSourceLabel(row.model.source)} · {row.model.detail || row.model.baseUrl || '-'}</small>
                  </dd>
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
                <Button disabled={Boolean(actionAgentId)} loading={actionAgentId === row.agent.id} size="small" onClick={() => void runAction(row.agent.id, 'prepare')}>
                  准备容器
                </Button>
                <Button disabled={Boolean(actionAgentId) || row.container.running} loading={actionAgentId === row.agent.id} size="small" type="primary" onClick={() => void runAction(row.agent.id, 'start')}>
                  启动
                </Button>
                <Button danger disabled={Boolean(actionAgentId) || !row.container.running} loading={actionAgentId === row.agent.id} size="small" onClick={() => void runAction(row.agent.id, 'stop')}>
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

      <section className={`team-admin-band ${unboundContainers.length > 0 ? 'is-warning' : ''}`}>
        <SectionHeading
          eyebrow="Docker Orphans"
          title="未绑定容器处理"
          action={<span className="team-admin-pill">{unboundContainers.filter((container) => container.running).length} running</span>}
        />
        <div className="team-admin-orphan-list">
          {unboundContainers.map((container) => (
            <article className="team-admin-orphan-row" key={container.containerName}>
              <div className="team-admin-orphan-main">
                <span className="team-admin-avatar">?</span>
                <div>
                  <strong>{container.containerName}</strong>
                  <small>{container.running ? '运行中' : '已停止'} · {container.health || '无健康状态'} · {container.image || '未知镜像'}</small>
                  <small>Container: {shortId(container.containerId)} · Workspace: {container.mounts?.find((mount) => mount.destination === '/workspace')?.name || '-'}</small>
                </div>
              </div>
              <div className="team-admin-orphan-actions">
                <select
                  aria-label={`绑定 ${container.containerName} 到 Agent`}
                  disabled={Boolean(orphanAction) || bindableAgents.length === 0}
                  value={orphanBindTargets[container.containerName] ?? ''}
                  onChange={(event) => setOrphanBindTargets((current) => ({
                    ...current,
                    [container.containerName]: event.target.value,
                  }))}
                >
                  <option value="">选择要重新绑定的 Agent</option>
                  {bindableAgents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.profile?.agentName || agent.name}
                    </option>
                  ))}
                </select>
                <Button
                  disabled={Boolean(orphanAction) || bindableAgents.length === 0}
                  loading={orphanAction === container.containerName}
                  size="small"
                  onClick={() => void bindOrphanContainer(container.containerName)}
                >
                  重新绑定
                </Button>
                <Button
                  danger
                  disabled={Boolean(orphanAction) || container.running}
                  loading={orphanAction === container.containerName}
                  size="small"
                  onClick={() => void removeOrphanContainer(container)}
                >
                  删除容器
                </Button>
              </div>
            </article>
          ))}
          {unboundContainers.length === 0 ? <p className="team-admin-empty-line">当前没有发现未绑定的 Agent 容器。</p> : null}
        </div>
        <p className="team-admin-note">
          重新绑定适合容器记录丢失但工作区还要保留的情况；删除容器适合确认无用的已停止容器。删除不会清理 Docker volume，避免误删用户文件。
        </p>
      </section>
    </>
  );

  const renderUsers = () => (
    <>
      <div className="team-admin-metrics">
        <Metric label="全部用户" value={users.length} detail={`${users.filter((user) => user.role === 'user').length} 个普通用户`} />
        <Metric label="管理员" value={users.filter((user) => user.role === 'admin').length} detail="拥有平台级操作权限" />
        <Metric label="Agent 绑定" value={agents.length} detail={`${agents.filter((agent) => agent.containerName).length} 个有容器记录`} />
        <Metric label="待初始化" value={agents.filter((agent) => !agent.profile).length} detail="尚未完成个人 Agent 配置" />
      </div>
      <section className="team-admin-band">
        <SectionHeading eyebrow="Accounts" title="平台用户" />
        <div className="team-admin-create-user">
          <input aria-label="用户名" placeholder="用户名" value={newUser.username} onChange={(event) => setNewUser((current) => ({ ...current, username: event.target.value }))} />
          <input aria-label="显示名称" placeholder="显示名称" value={newUser.name} onChange={(event) => setNewUser((current) => ({ ...current, name: event.target.value }))} />
          <input aria-label="初始密码" placeholder="初始密码" type="password" value={newUser.password} onChange={(event) => setNewUser((current) => ({ ...current, password: event.target.value }))} />
          <select aria-label="用户角色" value={newUser.role} onChange={(event) => setNewUser((current) => ({ ...current, role: event.target.value === 'admin' ? 'admin' : 'user' }))}>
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
              <Button disabled={Boolean(actionAgentId)} loading={actionAgentId === user.id} size="small" onClick={() => void resetPassword(user)}>
                重置密码
              </Button>
              <Button danger disabled={user.id === currentUser.id || Boolean(actionAgentId)} loading={actionAgentId === user.id} size="small" onClick={() => void deleteUser(user)}>
                移除
              </Button>
            </article>
          ))}
        </div>
      </section>
    </>
  );

  const renderModels = () => (
    <>
      <div className="team-admin-metrics">
        <Metric label="模型服务" value={modelReachability} detail={modelName} />
        <Metric label="Agent 接入" value={rows.filter((row) => row.model.name || row.sidecar?.status?.model).length} detail={`${rows.filter((row) => row.sidecar?.ok).length} 个 Sidecar 正常`} />
        <Metric label="Gateway" value={platform?.gateway?.connected ? '已连接' : '未连接'} detail={platform?.gateway?.endpoint || 'OpenClaw Gateway'} />
        <Metric label="平台默认" value={modelName} detail={modelEndpoint} />
      </div>
      <section className="team-admin-band">
        <SectionHeading eyebrow="Model Runtime" title="模型运行情况" />
        <div className="team-admin-model-grid">
          <div className="team-admin-model-panel">
            <span className="team-admin-model-kicker">模型服务</span>
            <strong>{modelName}</strong>
            <mark className={`team-admin-status ${modelReachability === '已接入' ? 'is-running' : 'is-idle'}`}>{modelReachability}</mark>
          </div>
          <dl className="team-admin-config-list">
            <div>
              <dt>提供方</dt>
              <dd>{platform?.model.type || '-'}</dd>
            </div>
            <div>
              <dt>API 地址</dt>
              <dd title={modelEndpoint}>{modelEndpoint}</dd>
            </div>
            <div>
              <dt>平台默认</dt>
              <dd>{modelName}</dd>
            </div>
            <div>
              <dt>Agent 侧接入</dt>
              <dd>{rows.filter((row) => row.model.name || row.sidecar?.status?.model).length} 个实例</dd>
            </div>
            <div>
              <dt>Sidecar 正常</dt>
              <dd>{rows.filter((row) => row.sidecar?.ok).length} 个</dd>
            </div>
            <div>
              <dt>Gateway</dt>
              <dd>{platform?.gateway?.connected ? '已连接' : '未连接'}</dd>
            </div>
          </dl>
        </div>
        <p className="team-admin-note">
          这里展示平台默认模型和 Agent 侧可见的模型连接。容器列表中的模型字段会标注来源：运行时、Agent 配置或平台默认。
        </p>
      </section>
    </>
  );

  const renderPermissions = () => (
    <section className="team-admin-band">
      <SectionHeading eyebrow="Access Control" title="管理员权限边界" />
      <div className="team-admin-policy-grid">
        {[
          ['用户管理', '创建账号、重置密码、移除非当前登录账号。'],
          ['容器管理', '准备、启动、停止用户 Agent 容器，不直接删除运行中容器。'],
          ['模型观察', '查看模型 API 与 Agent 接入状态，后续可加入模型重启审批。'],
          ['审计留痕', '关键管理动作应写入审计记录，便于回放和定位事故。'],
        ].map(([title, detail]) => (
          <article className="team-admin-policy-item" key={title}>
            <Icon name="check-circle" />
            <div>
              <strong>{title}</strong>
              <small>{detail}</small>
            </div>
          </article>
        ))}
      </div>
    </section>
  );

  const renderAudit = () => (
    <section className="team-admin-band">
      <SectionHeading eyebrow="Audit" title="近期管理动作" />
      <div className="team-admin-audit-list">
        {[
          ['只读快照', `当前管理员 ${currentUser.username} 打开控制台并刷新平台摘要。`],
          ['容器动作', '准备、启动、停止 Agent 容器会通过后端管理员接口执行。'],
          ['用户动作', '创建、重置密码、移除用户均需管理员身份校验。'],
        ].map(([title, detail]) => (
          <article className="team-admin-audit-row" key={title}>
            <span>{title}</span>
            <p>{detail}</p>
          </article>
        ))}
      </div>
      <p className="team-admin-note">当前审计为前端说明视图；后续建议落库保存 actor、action、target、result、createdAt。</p>
    </section>
  );

  const sectionBody = {
    users: renderUsers,
    containers: renderContainers,
    models: renderModels,
    permissions: renderPermissions,
    audit: renderAudit,
  }[activeSection];

  return (
    <section className="team-admin-page">
      <header className="team-admin-topbar">
        <div>
          <Text type="secondary">玄知一体机管理控制台</Text>
          <h1>平台、容器、模型与权限</h1>
          <p>当前管理员：{currentUser.username}。这里与普通用户工作台隔离，只处理平台级运维和权限动作。</p>
        </div>
        <div className="team-admin-hero-actions">
          <Button icon={<Icon name="loader" />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        </div>
      </header>

      {sectionBody()}
    </section>
  );
}
