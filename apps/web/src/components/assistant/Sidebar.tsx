import { useState, type ReactNode } from 'react';
import { Conversations } from '@ant-design/x';

import { Avatar, Button, Input, Modal, Text, Tooltip } from '../ui';
import { Icon } from '../ui/icons';
import type { FileAssetCategory, Task, User } from '../../types/protocol';
import { SettingsCenter } from './SettingsCenter';

type SidebarProps = {
  activeKey?: string;
  activeAdminSection?: AdminSectionKey;
  activeAgentId: string;
  activeWorkspace: WorkspaceKey;
  agentItems: SidebarAgentItem[];
  collapsed: boolean;
  currentUser: User;
  activeFileCategory: FileAssetCategory | 'all';
  fileCounts: Record<FileAssetCategory | 'all', number>;
  agentsLoading?: boolean;
  tasks: Task[];
  canCreateConversation: boolean;
  onActiveChange: (taskId: string) => void;
  onAdminSectionChange?: (section: AdminSectionKey) => void;
  onAgentSelect: (agentId: string) => void;
  onCreateConversation: () => void;
  onCreateAgent: () => void;
  onFileCategoryChange: (category: FileAssetCategory | 'all') => void;
  activeSkillSection: SkillSectionKey;
  onSkillSectionChange: (section: SkillSectionKey) => void;
  onToggleSidebar: () => void;
  onWorkspaceChange: (workspace: WorkspaceKey) => void;
  onLogout: () => void;
};

export type WorkspaceKey = 'chat' | 'file' | 'skills' | 'team';
export type AdminSectionKey = 'users' | 'containers' | 'models' | 'permissions' | 'audit';
export type SkillSectionKey = 'store' | 'packs' | 'mine' | 'sources';

export type SidebarAgentItem = {
  id: string;
  name: string;
  description: string;
  avatar: string;
  tone: string;
  isRunning: boolean;
};

const activeTaskStatuses = new Set<Task['status']>(['created', 'planning', 'running', 'waiting_approval']);

function isTaskActive(status: Task['status']) {
  return activeTaskStatuses.has(status);
}

function formatConversationTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

const userNavRailItems: Array<{ key: WorkspaceKey; label: string; icon: ReactNode }> = [
  { key: 'chat', label: '对话', icon: <Icon name="message" /> },
  { key: 'file', label: '文件', icon: <Icon name="file-text" /> },
  { key: 'skills', label: '能力', icon: <Icon name="book" /> },
];

const adminSectionItems: Array<{
  key: AdminSectionKey;
  label: string;
  description: string;
  icon: ReactNode;
}> = [
  { key: 'users', label: '用户', description: '账号、角色、密码维护', icon: <Icon name="user" /> },
  { key: 'containers', label: 'Docker 容器', description: 'Agent 实例与孤儿容器', icon: <Icon name="database" /> },
  { key: 'models', label: '模型运行情况', description: 'vLLM / Qwen 接入状态', icon: <Icon name="experiment" /> },
  { key: 'permissions', label: '权限', description: '管理员边界与操作策略', icon: <Icon name="lock" /> },
  { key: 'audit', label: '审计', description: '近期管理动作与风险', icon: <Icon name="file-search" /> },
];

const fileCategories: Array<{ key: FileAssetCategory | 'all'; label: string; icon: ReactNode }> = [
  { key: 'all', label: '全部类型', icon: <Icon name="folder" /> },
  { key: 'documents', label: '文档', icon: <Icon name="file-text" /> },
  { key: 'spreadsheets', label: '表格', icon: <Icon name="table" /> },
  { key: 'images', label: '图片', icon: <Icon name="image" /> },
  { key: 'code', label: '代码', icon: <Icon name="file-search" /> },
  { key: 'presentations', label: 'PPT', icon: <Icon name="book" /> },
  { key: 'reports', label: 'PDF', icon: <Icon name="file-search" /> },
  { key: 'others', label: '其他', icon: <Icon name="more" /> },
];

const skillSections: Array<{ key: SkillSectionKey; label: string; description: string; icon: ReactNode }> = [
  { key: 'store', label: '商店', description: '发现资源', icon: <Icon name="book" /> },
  { key: 'packs', label: '能力包', description: '一键配置', icon: <Icon name="grid" /> },
  { key: 'mine', label: '我的', description: '已装能力', icon: <Icon name="check-circle" /> },
  { key: 'sources', label: '来源', description: '扫描注册', icon: <Icon name="settings" /> },
];

function FileSidebarPanel({
  activeCategory,
  counts,
  onCategoryChange,
}: {
  activeCategory: FileAssetCategory | 'all';
  counts: Record<FileAssetCategory | 'all', number>;
  onCategoryChange: (category: FileAssetCategory | 'all') => void;
}) {
  return (
    <div className="file-sidebar-panel">
      <Text className="file-sidebar-title" strong>
        文件空间
      </Text>
      <div className="file-sidebar-storage">
        <span>云端文件</span>
        <span>
          <Icon name="cloud" />
          {counts.all} 个文件
        </span>
      </div>
      <div className="file-category-list" aria-label="文件分类">
        {fileCategories.map((item) => (
          <button
            className={item.key === activeCategory ? 'file-category-item is-active' : 'file-category-item'}
            key={item.key}
            type="button"
            onClick={() => onCategoryChange(item.key)}
          >
            <span className="file-category-main">
              {item.icon}
              <span>{item.label}</span>
            </span>
            <span className="file-category-count">{counts[item.key] ?? 0}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function SkillSidebarPanel({
  activeSection,
  onSectionChange,
}: {
  activeSection: SkillSectionKey;
  onSectionChange: (section: SkillSectionKey) => void;
}) {
  return (
    <div className="skill-sidebar-panel">
      <Text className="file-sidebar-title" strong>
        能力中心
      </Text>
      <div className="skill-sidebar-list" aria-label="能力中心导航">
        {skillSections.map((item) => (
          <button
            className={item.key === activeSection ? 'skill-sidebar-item is-active' : 'skill-sidebar-item'}
            key={item.key}
            type="button"
            onClick={() => onSectionChange(item.key)}
          >
            <span className="skill-sidebar-icon">{item.icon}</span>
            <span>
              <strong>{item.label}</strong>
              <small>{item.description}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Sidebar({
  activeKey,
  activeAdminSection = 'containers',
  activeAgentId,
  activeWorkspace,
  agentItems,
  collapsed,
  currentUser,
  activeFileCategory,
  fileCounts,
  agentsLoading = false,
  tasks,
  canCreateConversation,
  onActiveChange,
  onAdminSectionChange,
  onAgentSelect,
  onCreateConversation,
  onCreateAgent,
  onFileCategoryChange,
  activeSkillSection,
  onSkillSectionChange,
  onToggleSidebar,
  onWorkspaceChange,
  onLogout,
}: SidebarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const hasActiveTask = agentItems.some((agent) => agent.isRunning);
  const isAdmin = currentUser.role === 'admin';
  const navRailItems = userNavRailItems;

  const sortedTasks = [...tasks].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const conversationItems = sortedTasks.map((task) => {
    const taskActive = isTaskActive(task.status);
    const isSessionTask = task.id.startsWith('session_');
    const timeLabel = formatConversationTime(task.updatedAt);

    return {
      key: task.id,
      label: (
        <span className="conversation-title">
          <span className="conversation-title-text">{task.title}</span>
          {isSessionTask ? <span className="conversation-badge" title="OpenClaw 历史会话">历史</span> : null}
          {timeLabel ? <span className="conversation-title-time">{timeLabel}</span> : null}
        </span>
      ),
      icon: taskActive ? (
        <span className="conversation-item-spinner" aria-label="任务进行中">
          <Icon name="loader" />
        </span>
      ) : isSessionTask ? (
        <Icon name="clock" />
      ) : (
        <Icon name="message" />
      ),
    };
  });

  return (
    <aside className={`assistant-sidebar ${collapsed ? 'is-rail-only' : ''} ${isAdmin ? 'is-admin-sidebar' : ''}`}>
      <nav className="assistant-nav-rail" aria-label="主导航">
        <button
          className="nav-avatar-trigger"
          type="button"
          aria-label="Open profile"
          onClick={() => setProfileOpen(true)}
        >
          <Avatar size={38} icon={<Icon name="user" />} />
        </button>
        <div className="nav-rail-list">
          {isAdmin ? adminSectionItems.map((item) => (
              <button
                key={item.key}
                className={item.key === activeAdminSection ? 'nav-rail-item is-active' : 'nav-rail-item'}
                type="button"
                aria-current={item.key === activeAdminSection ? 'page' : undefined}
                onClick={() => onAdminSectionChange?.(item.key)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            )) : navRailItems.map((item) => (
              <button
                key={item.key}
                className={item.key === activeWorkspace ? 'nav-rail-item is-active' : 'nav-rail-item'}
                type="button"
                aria-current={item.key === activeWorkspace ? 'page' : undefined}
                onClick={() => onWorkspaceChange(item.key)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
        </div>
        <div className="nav-rail-bottom">
          <Tooltip title="展开侧栏">
            <button
              className="nav-rail-icon collapsed-toolbar-button collapsed-expand-button"
              type="button"
              aria-label="展开侧栏"
              tabIndex={collapsed ? 0 : -1}
              onClick={onToggleSidebar}
            >
              <Icon name="chevron-right-panel" />
            </button>
          </Tooltip>
          <Tooltip title="搜索会话">
            <button
              className="nav-rail-icon collapsed-toolbar-button"
              type="button"
              aria-label="搜索会话"
              tabIndex={collapsed ? 0 : -1}
              onClick={onToggleSidebar}
            >
              <Icon name="search" />
            </button>
          </Tooltip>
          <Tooltip title="开启新对话">
            <button
              className="nav-rail-icon collapsed-toolbar-button collapsed-new-chat-button"
              type="button"
              aria-label="开启新对话"
              disabled={!canCreateConversation}
              tabIndex={collapsed ? 0 : -1}
              onClick={onCreateConversation}
            >
              <Icon name="plus" />
            </button>
          </Tooltip>
          <button className="nav-rail-icon settings-rail-button" type="button" aria-label="设置" onClick={() => setSettingsOpen(true)}>
            <Icon name="settings" />
          </button>
        </div>
      </nav>

      <div className="assistant-sidebar-panel" aria-hidden={collapsed}>
        {activeWorkspace === 'file' ? (
          <FileSidebarPanel
            activeCategory={activeFileCategory}
            counts={fileCounts}
            onCategoryChange={onFileCategoryChange}
          />
        ) : activeWorkspace === 'skills' ? (
          <SkillSidebarPanel
            activeSection={activeSkillSection}
            onSectionChange={onSkillSectionChange}
          />
        ) : activeWorkspace === 'team' ? (
          <div className="admin-sidebar-panel">
            <div className="admin-sidebar-header">
              <Text className="file-sidebar-title" strong>
                {adminSectionItems.find((item) => item.key === activeAdminSection)?.label ?? '管理控制台'}
              </Text>
              <Text type="secondary">
                {adminSectionItems.find((item) => item.key === activeAdminSection)?.description ?? '平台级管理能力'}
              </Text>
            </div>
            <div className="admin-sidebar-summary">
              <span>当前模块</span>
              <strong>{adminSectionItems.find((item) => item.key === activeAdminSection)?.label}</strong>
              <small>操作只作用于平台管理域，不进入普通用户聊天工作台。</small>
            </div>
          </div>
        ) : (
          <>
            <Input className="sidebar-search" prefix={<Icon name="search" />} placeholder="搜索" aria-label="搜索会话" />

            <div className="sidebar-action-stack">
              <Button
                icon={(
                  <span className="new-chat-plus-mark">
                    <Icon name="plus" />
                  </span>
                )}
                className="new-chat-button"
                disabled={!canCreateConversation}
                onClick={onCreateConversation}
              >
                <span className="new-chat-label">开启新对话</span>
              </Button>
              {currentUser.role === 'admin' ? (
                <Button icon={<Icon name="user" />} className="new-agent-button" onClick={onCreateAgent}>
                  新建 Agent
                </Button>
              ) : null}
            </div>
              {agentsLoading ? (
                <div className="agent-list-loading" aria-live="polite">
                  <span className="agent-card-spinner">
                    <Icon name="loader" />
                  </span>
                  <span>
                    <Text strong>正在加载 Agent</Text>
                    <Text type="secondary">读取账号绑定和运行时状态</Text>
                  </span>
                </div>
              ) : null}

            <div className="agent-list" aria-label="Agent 列表" data-has-active-task={hasActiveTask ? 'true' : 'false'}>
              {agentItems.map((agent) => {
                const selected = agent.id === activeAgentId;

                return (
                  <button
                    key={agent.id}
                    className={[
                      'assistant-agent-card',
                      selected ? 'is-active' : '',
                      agent.isRunning ? 'is-running' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    type="button"
                    onClick={() => onAgentSelect(agent.id)}
                  >
                    <span className="agent-card-avatar-wrap">
                      <span className={`agent-card-avatar is-${agent.tone}`}>
                        {agent.avatar === 'thunderbolt' ? <Icon name="thunderbolt" /> : agent.avatar}
                      </span>
                      {agent.isRunning ? (
                        <span className="agent-card-spinner" aria-label="任务进行中">
                          <Icon name="loader" />
                        </span>
                      ) : null}
                    </span>
                    <span className="agent-card-copy">
                      <Text strong>{agent.name}</Text>
                      <Text type="secondary">{agent.description || '主对话'}</Text>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="sidebar-section-row is-sessions">
              <span>对话</span>
              <small>{sortedTasks.length} 条</small>
            </div>

            <Conversations
              className="conversation-list"
              activeKey={activeKey}
              items={conversationItems}
              onActiveChange={onActiveChange}
            />
          </>
        )}
      </div>

      <Modal
        title="设置"
        open={settingsOpen}
        footer={null}
        width={960}
        className="settings-modal"
        centered
        onCancel={() => setSettingsOpen(false)}
      >
        <SettingsCenter activeAgentId={activeAgentId} currentUser={currentUser} onLogout={onLogout} />
      </Modal>
      <Modal
        title="个人"
        open={profileOpen}
        footer={null}
        width={360}
        className="profile-modal"
        centered
        onCancel={() => setProfileOpen(false)}
      >
        <div className="profile-popover-panel">
          <Avatar size={52} icon={<Icon name="user" />} />
          <div className="profile-popover-copy">
            <Text strong>{currentUser.name}</Text>
            <Text type="secondary">{currentUser.role === 'admin' ? '管理员账号' : '普通用户账号'}</Text>
          </div>
          <div className="profile-popover-actions">
            <Button className="profile-action-button" onClick={() => { setProfileOpen(false); setSettingsOpen(true); }}>
              <Icon name="settings" />
              打开设置
            </Button>
            <Button type="text" className="profile-action-button is-subtle" onClick={onLogout}>
              <Icon name="log-out" />
              退出登录
            </Button>
          </div>
        </div>
      </Modal>
    </aside>
  );
}
