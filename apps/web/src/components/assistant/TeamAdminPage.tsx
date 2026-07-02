import { useEffect, useMemo, useState } from 'react';

import * as adminApi from '../../services/adminApi';
import type { Agent, User } from '../../types/protocol';
import { Button, Text, toast } from '../ui';
import { Icon } from '../ui/icons';

type TeamAdminPageProps = {
  currentUser: User;
};

type AdminSnapshot = {
  users: User[];
  agents: Agent[];
  runtimeAgents: adminApi.AdminRuntimeAgent[];
  stats?: adminApi.AdminStats;
};

function statusLabel(status: Agent['status']) {
  if (status === 'running') return '运行中';
  if (status === 'idle') return '空闲';
  if (status === 'error') return '异常';
  return '离线';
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
  return value.length > 18 ? `${value.slice(0, 10)}...${value.slice(-6)}` : value;
}

function runtimeState(row: adminApi.AdminRuntimeAgent) {
  if (!row.container.exists) return { label: '未创建容器', tone: 'offline' };
  if (!row.container.running) return { label: '已停止', tone: 'offline' };
  if (row.container.health === 'healthy' && row.sidecar?.ok) return { label: '可用', tone: 'running' };
  if (row.container.health === 'healthy') return { label: '容器健康', tone: 'idle' };
  return { label: row.container.health || '检查中', tone: 'error' };
}

export function TeamAdminPage({ currentUser }: TeamAdminPageProps) {
  const [snapshot, setSnapshot] = useState<AdminSnapshot>({
    users: [],
    agents: [],
    runtimeAgents: [],
  });
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [users, agents, stats, runtimeAgents] = await Promise.all([
        adminApi.listUsers(),
        adminApi.listAgents(),
        adminApi.getStats(),
        adminApi.listRuntimeAgents(),
      ]);
      setSnapshot({ users, agents, stats, runtimeAgents });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载管理信息失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const rows = useMemo(
    () => snapshot.runtimeAgents.map((row) => ({
      ...row,
      user: row.user ?? snapshot.users.find((user) => user.id === row.agent.userId),
      state: runtimeState(row),
    })),
    [snapshot.runtimeAgents, snapshot.users],
  );

  const runningContainers = rows.filter((row) => row.container.running).length;
  const healthyContainers = rows.filter((row) => row.container.health === 'healthy').length;

  return (
    <section className="team-admin-page">
      <header className="team-admin-header">
        <div>
          <Text type="secondary">一体机运行时管理</Text>
          <h1>容器、用户与 Agent</h1>
        </div>
        <Button icon={<Icon name="loader" />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
      </header>

      <div className="team-admin-metrics">
        <div className="team-admin-metric">
          <span>用户</span>
          <strong>{snapshot.stats?.users ?? snapshot.users.length}</strong>
        </div>
        <div className="team-admin-metric">
          <span>Agent</span>
          <strong>{snapshot.stats?.agents ?? snapshot.agents.length}</strong>
        </div>
        <div className="team-admin-metric">
          <span>运行容器</span>
          <strong>{runningContainers}</strong>
        </div>
        <div className="team-admin-metric">
          <span>健康容器</span>
          <strong>{healthyContainers}</strong>
        </div>
        <div className="team-admin-metric">
          <span>管理员</span>
          <strong>{currentUser.username}</strong>
        </div>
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
                  <mark className={`team-admin-status is-${row.state.tone}`}>
                    {row.state.label}
                  </mark>
                </div>
                <small>
                  {row.user?.name || row.user?.username || '未知用户'} · {row.user?.role === 'admin' ? '管理员' : '成员'} · {statusLabel(row.agent.status)}
                </small>
              </div>
            </div>

            <dl className="team-admin-runtime-grid">
              <div>
                <dt>容器</dt>
                <dd title={row.agent.containerName || undefined}>{shortId(row.agent.containerName)}</dd>
              </div>
              <div>
                <dt>镜像</dt>
                <dd title={row.container.image}>{row.container.image || row.agent.templateId || '-'}</dd>
              </div>
              <div>
                <dt>Volume</dt>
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
              <span>Agent ID: {shortId(row.agent.id)}</span>
              <span>容器 ID: {shortId(row.container.containerId)}</span>
              <span>
                工作区: {row.container.mounts?.find((mount) => mount.destination === '/workspace')?.name || row.agent.volumeName || '-'}
              </span>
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
  );
}
