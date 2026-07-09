import { useEffect, useMemo, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';

import {
  getSkillCatalogItem,
  installAgentBundle,
  installAgentSkill,
  listAgentBundles,
  listAgentExtensions,
  listAgentSkills,
  listCapabilityBundles,
  listCapabilityExtensions,
  listSkillCatalog,
  registerAgentExtension,
  unregisterAgentExtension,
  uninstallAgentBundle,
  uninstallAgentSkill,
  updateAgentSkill,
  type CapabilityBundleItem,
  type CapabilityExtensionItem,
  type InstalledAgentBundle,
  type InstalledAgentSkill,
  type RegisteredAgentExtension,
  type SkillCatalogItem,
} from '../../services/agentApi';
import { Button, Empty, Popover, Text, toast } from '../ui';
import { Icon } from '../ui/icons';

type CapabilityTab = 'store' | 'packs' | 'mine' | 'sources';
type StoreKind = 'skills' | 'tools' | 'plugins';
type SkillAction = 'bundle' | 'install' | 'toggle' | 'uninstall' | 'uninstall-bundle';
type ExtensionAction = 'register' | 'unregister';
type BundleIconName = ComponentProps<typeof Icon>['name'];
type CategoryFilter = 'all' | string;

type CategoryOption = {
  key: CategoryFilter;
  label: string;
  count: number;
};

type CapabilityBundle = {
  id: string;
  name: string;
  summary: string;
  description: string;
  icon?: BundleIconName;
  skillSlugs: string[];
  tools: string[];
  plugins: string[];
  instruction: string;
  category?: string;
};

type DisplayBundle = CapabilityBundleItem | CapabilityBundle;

const categoryLabels: Record<string, string> = {
  all: '全部分类',
  bundle: '能力包',
  crypto: '安全',
  data: '数据',
  development: '开发',
  document: '文档',
  email: '邮件',
  productivity: '效率',
  research: '科研',
  security: '安全',
  system: '系统',
  workflow: '工作流',
  general: '通用',
};

const categoryIcons: Record<string, 'book' | 'database' | 'file-text' | 'grid' | 'lock' | 'mail' | 'settings' | 'table' | 'tool'> = {
  bundle: 'grid',
  crypto: 'lock',
  data: 'table',
  development: 'tool',
  document: 'file-text',
  email: 'mail',
  productivity: 'tool',
  research: 'book',
  security: 'lock',
  system: 'settings',
  workflow: 'grid',
  general: 'tool',
};

const categoryOrder = [
  'development',
  'research',
  'document',
  'data',
  'email',
  'productivity',
  'security',
  'crypto',
  'workflow',
  'bundle',
  'system',
  'general',
];

const riskLabels: Record<SkillCatalogItem['riskLevel'], string> = {
  low: '低风险',
  medium: '需确认',
  high: '高风险',
};

const installSteps = [
  '准备 Agent 容器',
  '写入技能文件',
  '刷新技能索引',
];

const capabilityTabs: Array<{
  key: CapabilityTab;
  label: string;
  summary: string;
  icon: 'book' | 'check-circle' | 'folder' | 'grid' | 'settings';
}> = [
  {
    key: 'store',
    label: '商店',
    summary: '发现资源',
    icon: 'book',
  },
  {
    key: 'packs',
    label: '能力包',
    summary: '任务模板',
    icon: 'grid',
  },
  {
    key: 'mine',
    label: '我的',
    summary: '已装能力',
    icon: 'check-circle',
  },
  {
    key: 'sources',
    label: '来源',
    summary: '扫描与注册',
    icon: 'settings',
  },
];

const storeKinds: Array<{
  key: StoreKind;
  label: string;
}> = [
  { key: 'skills', label: '技能' },
  { key: 'tools', label: '工具' },
  { key: 'plugins', label: '插件' },
];

const pageSubtitles: Record<CapabilityTab, string> = {
  mine: '当前 Agent 已配置能力',
  packs: '按任务模板组合技能、工具与插件',
  sources: '管理扫描目录与注册状态',
  store: '安装技能、工具与插件',
};

const capabilityBundles: CapabilityBundle[] = [
  {
    id: 'research-report-suite',
    name: '科研报告工作流',
    category: 'research',
    summary: '阅读论文、解析 PDF、分析表格，并产出可复核报告。',
    description: '适合论文调研、项目立项、技术路线比较和组会汇报准备。',
    icon: 'experiment',
    skillSlugs: ['complex-task-orchestrator', 'paper-reading-assistant', 'pdf-document-digest', 'data-table-analyst'],
    tools: ['file.read', 'pdf.extract', 'table.profile', 'workspace.write'],
    plugins: ['workspace-artifacts'],
    instruction: [
      '使用顺序：先用 PDF 文档解析建立材料目录，再用论文阅读助手提炼研究问题和方法，最后用数据表分析检查实验或业务表格。',
      '输出要求：把结论分成事实、推断、风险和待确认问题；引用文件名或章节来源；不要把不确定内容写成确定结论。',
    ].join('\n'),
  },
  {
    id: 'developer-delivery-suite',
    name: '开发交付工作流',
    category: 'development',
    summary: '审查代码、分析资料、整理结论，帮助复杂开发任务闭环。',
    description: '适合功能实现、Bug 排查、代码评审、技术方案沉淀。',
    icon: 'tool',
    skillSlugs: ['complex-task-orchestrator', 'code-review-companion', 'pdf-document-digest', 'data-table-analyst'],
    tools: ['workspace.read', 'file.read', 'table.profile', 'agent.context'],
    plugins: ['workspace-artifacts'],
    instruction: [
      '使用顺序：先读取需求和现有文档，再做代码审查，最后把缺陷、改动建议和测试计划整理为可执行清单。',
      '输出要求：优先报告真实风险；每个结论都说明依据；涉及修改时给出验证方式。',
    ].join('\n'),
  },
  {
    id: 'secure-communication-suite',
    name: '安全沟通工作流',
    category: 'security',
    summary: '处理邮件、识别敏感材料、审查风险回复。',
    description: '适合安全场景下的邮件处理、材料初筛、外部沟通草稿。',
    icon: 'lock',
    skillSlugs: ['complex-task-orchestrator', 'email-drafting-assistant', 'crypto-material-triage', 'code-review-companion'],
    tools: ['mail.read', 'mail.search', 'mail.send', 'workspace.read'],
    plugins: ['mail-connector'],
    instruction: [
      '使用顺序：先判断材料是否敏感，再整理邮件来意和待办，最后生成需要用户确认的回复草稿。',
      '输出要求：发送前必须让用户确认收件人、主题、正文和附件；不要泄露密钥、令牌或未授权材料。',
    ].join('\n'),
  },
];

function readableCategory(category: string) {
  return categoryLabels[category] ?? category;
}

function sortCategories(left: string, right: string) {
  const leftIndex = categoryOrder.indexOf(left);
  const rightIndex = categoryOrder.indexOf(right);
  if (leftIndex !== -1 || rightIndex !== -1) {
    return (leftIndex === -1 ? Number.MAX_SAFE_INTEGER : leftIndex)
      - (rightIndex === -1 ? Number.MAX_SAFE_INTEGER : rightIndex);
  }
  return readableCategory(left).localeCompare(readableCategory(right), 'zh-CN');
}

function buildCategoryOptions<T>(items: T[], getCategory: (item: T) => string): CategoryOption[] {
  const counts = new Map<string, number>();
  items.forEach((item) => {
    const category = getCategory(item);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  });

  return [
    { key: 'all', label: '全部分类', count: items.length },
    ...[...counts.entries()]
      .sort(([left], [right]) => sortCategories(left, right))
      .map(([key, count]) => ({ key, label: readableCategory(key), count })),
  ];
}

function categoryMatches(category: string, filter: CategoryFilter) {
  return filter === 'all' || category === filter;
}

function skillIconName(skill: Pick<SkillCatalogItem, 'category'>) {
  return categoryIcons[skill.category] ?? 'tool';
}

function bundleIconName(bundle: DisplayBundle): BundleIconName {
  if ('icon' in bundle && bundle.icon) return bundle.icon;
  if ('category' in bundle && bundle.category) return categoryIcons[bundle.category] ?? 'grid';
  return 'grid';
}

function bundleCategory(bundle: DisplayBundle) {
  return 'category' in bundle && bundle.category ? bundle.category : 'workflow';
}

function bundleSlug(bundle: DisplayBundle) {
  return 'slug' in bundle ? bundle.slug : bundle.id;
}

function bundleSkillSlugs(bundle: DisplayBundle) {
  return 'dependencies' in bundle ? bundle.dependencies.skills : bundle.skillSlugs;
}

function bundleTools(bundle: DisplayBundle) {
  return 'dependencies' in bundle ? bundle.dependencies.tools : bundle.tools;
}

function bundlePlugins(bundle: DisplayBundle) {
  return 'dependencies' in bundle ? bundle.dependencies.plugins : bundle.plugins;
}

function bundleWorkflowText(bundle: DisplayBundle) {
  if ('workflow' in bundle && bundle.workflow.length) return bundle.workflow.join('\n');
  if ('instruction' in bundle) return bundle.instruction;
  return bundle.description;
}

function DetailSection({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="skill-floating-section">
      <h3>{title}</h3>
      <div className="skill-floating-section-body">{children}</div>
    </section>
  );
}

function extensionKey(extension: Pick<CapabilityExtensionItem, 'kind' | 'slug'>) {
  return `${extension.kind}:${extension.slug}`;
}

function upsertByKey<T>(items: T[], next: T | undefined, getKey: (item: T) => string) {
  if (!next) return items;
  const nextKey = getKey(next);
  const found = items.some((item) => getKey(item) === nextKey);
  return found
    ? items.map((item) => (getKey(item) === nextKey ? next : item))
    : [...items, next];
}

function upsertManyByKey<T>(items: T[], nextItems: T[] | undefined, getKey: (item: T) => string) {
  if (!nextItems?.length) return items;
  const merged = new Map(items.map((item) => [getKey(item), item]));
  nextItems.forEach((item) => {
    merged.set(getKey(item), item);
  });
  return [...merged.values()];
}

function compactDescription(text: string, maxLength = 30) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}...` : normalized;
}

function bundlePendingDependencyCount(result: Awaited<ReturnType<typeof installAgentBundle>>) {
  const skippedPending = (result.skipped ?? [])
    .filter((item) => item.status !== 'already-installed' && item.status !== 'already-registered' && item.status !== 'not-implemented')
    .length;
  return skippedPending + (result.missing?.length ?? 0) + (result.failed?.length ?? 0);
}

function bundleInstallMessage(result: Awaited<ReturnType<typeof installAgentBundle>>) {
  const skillCount = result.installedSkills?.length ?? 0;
  const extensionCount = result.registeredExtensions?.length ?? 0;
  const pendingCount = bundlePendingDependencyCount(result);
  const contractOnlyCount = (result.skipped ?? []).filter((item) => item.status === 'not-implemented').length;
  const syncedParts = [
    skillCount ? `${skillCount} 个技能` : '',
    extensionCount ? `${extensionCount} 个扩展` : '',
  ].filter(Boolean);
  const syncText = syncedParts.length ? `，已同步 ${syncedParts.join('、')}` : '';
  const contractText = contractOnlyCount ? `；${contractOnlyCount} 个扩展为预留接口` : '';
  return pendingCount
    ? `能力包已安装${syncText}${contractText}；${pendingCount} 个依赖待处理`
    : `能力包已安装${syncText}${contractText}`;
}

function extensionIconName(extension: Pick<CapabilityExtensionItem, 'kind'>) {
  return extension.kind === 'plugin' ? 'grid' : 'tool';
}

function extensionKindLabel(extension: Pick<CapabilityExtensionItem, 'kind'>) {
  return extension.kind === 'plugin' ? 'Plugin' : 'Tool';
}

function extensionKindText(extension: Pick<CapabilityExtensionItem, 'kind'>) {
  return extension.kind === 'plugin' ? '插件' : '工具';
}

function extensionCategory(extension: CapabilityExtensionItem) {
  const haystack = [
    extension.kind,
    extension.slug,
    extension.name,
    extension.summary,
    extension.description,
    extension.entry ?? '',
    ...extension.tags,
  ].join(' ').toLowerCase();

  if (/(mail|email|邮箱|邮件|oauth)/i.test(haystack)) return 'email';
  if (/(table|csv|excel|sql|表格|数据|统计)/i.test(haystack)) return 'data';
  if (/(web|search|research|网页|搜索|引用|调研)/i.test(haystack)) return 'research';
  if (/(report|pdf|export|file|报告|导出|文件|模板|文档)/i.test(haystack)) return 'document';
  if (/(calendar|meeting|knowledge|note|日程|会议|提醒|知识库|笔记|归档)/i.test(haystack)) return 'productivity';
  if (/(security|secure|risk|安全|敏感|确认|合同)/i.test(haystack)) return 'security';
  return extension.kind === 'plugin' ? 'workflow' : 'general';
}

function extensionRiskLabel(level?: 'low' | 'medium' | 'high') {
  if (!level) return undefined;
  return level === 'low' ? '低风险' : level === 'medium' ? '需确认' : '高风险';
}

function prettyJson(value: unknown) {
  return value ? JSON.stringify(value, null, 2) : '';
}

function SourceStatusPill({ children, tone = 'muted' }: { children: ReactNode; tone?: 'blue' | 'green' | 'muted' | 'warn' }) {
  return <span className={`capability-status-pill is-${tone}`}>{children}</span>;
}

function CapabilityStatePill({ children, tone = 'muted' }: { children: ReactNode; tone?: 'blue' | 'green' | 'muted' | 'warn' }) {
  return <span className={`capability-state-pill is-${tone}`}><i />{children}</span>;
}

function CapabilityActionMenu({
  busy,
  deleteLabel,
  disabled,
  menuLabel = '更多操作',
  onDelete,
}: {
  busy?: boolean;
  deleteLabel: string;
  disabled?: boolean;
  menuLabel?: string;
  onDelete?: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover
      content={(
        <div className="capability-action-menu" role="menu">
          <button
            className="capability-action-menu-item is-danger"
            type="button"
            disabled={disabled || busy}
            onClick={(event) => {
              setOpen(false);
              event.stopPropagation();
              onDelete?.();
            }}
            role="menuitem"
          >
            {busy ? <Icon name="loader" /> : <Icon name="x" />}
            <span>{busy ? '处理中...' : deleteLabel}</span>
          </button>
        </div>
      )}
      overlayClassName="capability-action-popover"
      open={open}
      onOpenChange={setOpen}
      placement="bottomRight"
      trigger="click"
    >
      <button
        aria-label={menuLabel}
        className="capability-more-trigger"
        type="button"
        disabled={disabled && !busy}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((current) => !current);
        }}
      >
        <Icon name="more" />
      </button>
    </Popover>
  );
}

function CapabilityFilterControls({
  category,
  categoryOptions,
  onlyUnjoined,
  onCategoryChange,
  onOnlyUnjoinedChange,
}: {
  category: CategoryFilter;
  categoryOptions: CategoryOption[];
  onlyUnjoined: boolean;
  onCategoryChange: (category: CategoryFilter) => void;
  onOnlyUnjoinedChange: (enabled: boolean) => void;
}) {
  const selected = categoryOptions.find((option) => option.key === category) ?? categoryOptions[0];

  return (
    <div className="capability-filter-controls">
      <label className="capability-category-select">
        <span>分类</span>
        <select
          aria-label="能力分类"
          value={selected?.key ?? 'all'}
          onChange={(event) => onCategoryChange(event.target.value)}
        >
          {categoryOptions.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label} ({option.count})
            </option>
          ))}
        </select>
      </label>
      <button
        aria-pressed={onlyUnjoined}
        className={onlyUnjoined ? 'capability-unjoined-toggle is-active' : 'capability-unjoined-toggle'}
        type="button"
        onClick={() => onOnlyUnjoinedChange(!onlyUnjoined)}
      >
        <span aria-hidden="true"><i /></span>
        仅显示未加入
      </button>
    </div>
  );
}

function SkillDetailOverlay({
  action,
  busySlug,
  detail,
  installed,
  onClose,
  onInstall,
  onToggle,
  onUninstall,
}: {
  action: SkillAction | null;
  busySlug: string | null;
  detail: SkillCatalogItem | null;
  installed?: InstalledAgentSkill;
  onClose: () => void;
  onInstall: (slug: string) => void;
  onToggle: (slug: string, enabled: boolean) => void;
  onUninstall: (slug: string) => void;
}) {
  if (!detail) return null;

  const enabled = installed?.enabled !== false;
  const busy = busySlug === detail.slug;
  const installing = busy && action === 'install';
  const installedPath = enabled
    ? `/workspace/skills/${detail.slug}/SKILL.md`
    : installed
      ? `/workspace/.xuanzhi/disabled-skills/${detail.slug}/SKILL.md`
      : `/workspace/skills/${detail.slug}/SKILL.md`;

  return (
    <div className="skill-floating-backdrop" role="presentation" onMouseDown={onClose}>
      <aside
        aria-label={`${detail.name} 详情`}
        className="skill-floating-panel"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="skill-floating-header">
          <span className={`skill-floating-icon is-${detail.category}`}>
            <Icon name={skillIconName(detail)} />
          </span>
          <div className="skill-floating-toolbar">
            {installed ? (
              <button
                className={enabled ? 'settings-switch is-on' : 'settings-switch'}
                type="button"
                aria-label={enabled ? '停用技能' : '启用技能'}
                aria-pressed={enabled}
                disabled={busy}
                onClick={() => onToggle(detail.slug, !enabled)}
              >
                <span />
              </button>
            ) : null}
            <button className="skill-floating-icon-button" type="button" aria-label="更多">
              <Icon name="more" />
            </button>
            <button className="skill-floating-icon-button" type="button" aria-label="关闭" onClick={onClose}>
              <Icon name="x" />
            </button>
          </div>
        </header>

        <div className="skill-floating-title">
          <h2>{detail.name} <span>Skill</span></h2>
          <p>{detail.description || detail.summary}</p>
        </div>

        <div className="skill-floating-meta">
          <span>{readableCategory(detail.category)}</span>
          <span>v{detail.version}</span>
          <span className={`skill-risk is-${detail.riskLevel}`}>{riskLabels[detail.riskLevel]}</span>
          {installed ? <span className="skill-state is-on">{enabled ? '已启用' : '已停用'}</span> : null}
        </div>

        {installing ? (
          <div className="skill-install-progress">
            {installSteps.map((step, index) => (
              <span
                className={index < 2 ? 'is-done' : index === 2 ? 'is-running' : ''}
                key={step}
              >
                <Icon name={index < 2 ? 'check' : 'loader'} />
                {step}
              </span>
            ))}
          </div>
        ) : null}

        <div className="skill-floating-scroll">
          <DetailSection title="能力说明">
            <p>{detail.description}</p>
          </DetailSection>

          <DetailSection title="依赖工具">
            <div className="skill-chip-row">
              {detail.category === 'email' ? (
                <>
                  <span>mail.read</span>
                  <span>mail.search</span>
                  <span>mail.send</span>
                </>
              ) : detail.category === 'document' ? (
                <>
                  <span>file.read</span>
                  <span>pdf.extract</span>
                </>
              ) : detail.category === 'data' ? (
                <>
                  <span>file.read</span>
                  <span>table.profile</span>
                </>
              ) : (
                <>
                  <span>workspace.read</span>
                  <span>agent.context</span>
                </>
              )}
            </div>
          </DetailSection>

          <DetailSection title="安装位置">
            <code className="skill-path">{installedPath}</code>
            <p className="skill-muted">安装并启用后，下一轮对话才会读取完整技能说明；停用后会移出可用技能目录。</p>
          </DetailSection>

          <DetailSection title="标签">
            <div className="skill-chip-row">
              {detail.tags.map((tag) => <span key={tag}>{tag}</span>)}
            </div>
          </DetailSection>
        </div>

        <footer className="skill-floating-footer">
          {installed ? (
            <Button
              type="text"
              danger
              loading={busy && action === 'uninstall'}
              onClick={() => onUninstall(detail.slug)}
            >
              卸载
            </Button>
          ) : <span />}
          <div>
            {installed ? (
              <Button
                type="primary"
                loading={busy && action === 'toggle'}
                onClick={() => onToggle(detail.slug, !enabled)}
              >
                {enabled ? '停用技能' : '启用技能'}
              </Button>
            ) : (
              <Button type="primary" loading={installing} onClick={() => onInstall(detail.slug)}>
                {installing ? '正在安装...' : '安装到当前 Agent'}
              </Button>
            )}
          </div>
        </footer>
      </aside>
    </div>
  );
}

function ExtensionDetailOverlay({
  action,
  busyKey,
  detail,
  extensionUnsupported,
  onClose,
  onRegister,
  onUnregister,
  registered,
}: {
  action: ExtensionAction | null;
  busyKey: string | null;
  detail: CapabilityExtensionItem | null;
  extensionUnsupported: boolean;
  onClose: () => void;
  onRegister: (extension: CapabilityExtensionItem) => void;
  onUnregister: (extension: CapabilityExtensionItem) => void;
  registered?: RegisteredAgentExtension;
}) {
  if (!detail) return null;

  const key = extensionKey(detail);
  const busy = busyKey === key;
  const permissions = detail.permissions ?? [];
  const confirmation = detail.confirmation;
  const runtime = detail.runtime;
  const inputSchema = prettyJson(detail.inputSchema);
  const outputSchema = prettyJson(detail.outputSchema);
  const riskLabel = extensionRiskLabel(confirmation?.riskLevel);

  return (
    <div className="skill-floating-backdrop" role="presentation" onMouseDown={onClose}>
      <aside
        aria-label={`${detail.name} 详情`}
        className="skill-floating-panel extension-floating-panel"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="skill-floating-header">
          <span className={`skill-floating-icon is-${detail.kind}`}>
            <Icon name={extensionIconName(detail)} />
          </span>
          <div className="skill-floating-toolbar">
            <button className="skill-floating-icon-button" type="button" aria-label="关闭" onClick={onClose}>
              <Icon name="x" />
            </button>
          </div>
        </header>

        <div className="skill-floating-title">
          <h2>{detail.name} <span>{extensionKindLabel(detail)}</span></h2>
          <p>{detail.description || detail.summary}</p>
        </div>

        <div className="skill-floating-meta">
          <span>{extensionKindText(detail)}</span>
          <span>v{detail.version}</span>
          {detail.entry ? <span>{detail.entry}</span> : null}
          {registered ? <span className="skill-state is-on">已注册</span> : null}
          {riskLabel ? <span className={`skill-risk is-${confirmation?.riskLevel}`}>{riskLabel}</span> : null}
        </div>

        <div className="skill-floating-scroll">
          <DetailSection title="能力说明">
            <p>{detail.summary || detail.description}</p>
          </DetailSection>

          <DetailSection title="执行契约">
            <div className="extension-contract-grid">
              <span><strong>输入 Schema</strong>{inputSchema ? '已声明' : '未声明'}</span>
              <span><strong>输出 Schema</strong>{outputSchema ? '已声明' : '未声明'}</span>
              <span><strong>执行器</strong>{runtime?.executor ?? '未接入'}</span>
              <span><strong>实现状态</strong>{runtime?.implemented ? '可执行' : '契约占位'}</span>
            </div>
          </DetailSection>

          <DetailSection title="权限声明">
            {permissions.length ? (
              <div className="extension-permission-list">
                {permissions.map((permission) => (
                  <span key={`${permission.scope}:${permission.reason}`}>
                    <strong>{permission.scope}</strong>
                    {permission.reason}
                    <small>{permission.required === false ? '可选' : '必需'}</small>
                  </span>
                ))}
              </div>
            ) : <p>这个 manifest 还没有声明权限。</p>}
          </DetailSection>

          <DetailSection title="确认策略">
            {confirmation ? (
              <>
                <p>{confirmation.required ? '执行有影响动作前需要用户确认。' : '低风险动作可由后续执行器自动运行。'}</p>
                {confirmation.reason ? <p>{confirmation.reason}</p> : null}
                {confirmation.actions?.length ? (
                  <div className="skill-chip-row">
                    {confirmation.actions.map((item) => <span key={item}>{item}</span>)}
                  </div>
                ) : null}
              </>
            ) : <p>这个 manifest 还没有声明确认策略。</p>}
          </DetailSection>

          {inputSchema ? (
            <DetailSection title="输入 Schema">
              <pre className="extension-schema-block">{inputSchema}</pre>
            </DetailSection>
          ) : null}

          {outputSchema ? (
            <DetailSection title="输出 Schema">
              <pre className="extension-schema-block">{outputSchema}</pre>
            </DetailSection>
          ) : null}

          <DetailSection title="注册位置">
            <code className="skill-path">/workspace/config/extensions.json</code>
          </DetailSection>

          <DetailSection title="标签">
            <div className="skill-chip-row">
              {detail.tags.length ? detail.tags.map((tag) => <span key={tag}>{tag}</span>) : <span>untagged</span>}
            </div>
          </DetailSection>
        </div>

        <footer className="skill-floating-footer">
          {registered ? (
            <Button
              type="text"
              danger
              loading={busy && action === 'unregister'}
              onClick={() => onUnregister(detail)}
            >
              移除
            </Button>
          ) : <span />}
          <div>
            <Button type="default" onClick={onClose}>关闭</Button>
            {registered ? (
              <Button type="primary" disabled>已注册</Button>
            ) : (
              <Button
                type="primary"
                loading={busy && action === 'register'}
                disabled={extensionUnsupported && !busy}
                onClick={() => onRegister(detail)}
              >
                {extensionUnsupported ? '需重建容器' : '注册到当前 Agent'}
              </Button>
            )}
          </div>
        </footer>
      </aside>
    </div>
  );
}

function CapabilityBundleCard({
  bundle,
  catalogBySlug,
  busy,
  installed,
  installedCount,
  registeredByKey,
  total,
  onInstall,
  onUninstall,
}: {
  bundle: DisplayBundle;
  catalogBySlug: Map<string, SkillCatalogItem>;
  busy: boolean;
  installed?: InstalledAgentBundle;
  installedCount: number;
  registeredByKey: Map<string, RegisteredAgentExtension>;
  total: number;
  onInstall: () => void;
  onUninstall?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const skills = bundleSkillSlugs(bundle);
  const tools = bundleTools(bundle);
  const plugins = bundlePlugins(bundle);
  const registeredDependencyCount = tools.filter((slug) => {
    const extension = registeredByKey.get(`tool:${slug}`);
    return Boolean(extension && extension.enabled !== false);
  }).length + plugins.filter((slug) => {
    const extension = registeredByKey.get(`plugin:${slug}`);
    return Boolean(extension && extension.enabled !== false);
  }).length;
  const dependencyTotal = total + tools.length + plugins.length;
  const missing = Math.max(0, dependencyTotal - installedCount - registeredDependencyCount);
  const complete = Boolean(installed) && missing === 0;
  const partial = Boolean(installed) && missing > 0;
  const drawerId = `capability-bundle-drawer-${bundleSlug(bundle)}`;
  return (
    <article className={expanded ? 'capability-bundle-card is-expanded' : 'capability-bundle-card'}>
      <div className="capability-bundle-main">
        <span className="capability-bundle-icon"><Icon name={bundleIconName(bundle)} /></span>
        <div>
          <h3>{bundle.name}</h3>
          <p>{bundle.summary}</p>
        </div>
      </div>
      <div className="capability-bundle-strip">
        <CapabilityStatePill tone={complete ? 'green' : 'warn'}>{complete ? '已启用' : partial ? '部分可用' : `缺 ${missing} 项`}</CapabilityStatePill>
        <SourceStatusPill>{total} 技能</SourceStatusPill>
        <SourceStatusPill>{tools.length} 工具</SourceStatusPill>
        <SourceStatusPill>{plugins.length} 插件</SourceStatusPill>
      </div>
      <div className="capability-bundle-deps">
        {skills.slice(0, 5).map((slug) => {
          const skill = catalogBySlug.get(slug);
          return (
            <span key={slug}>
              <Icon name={skill ? skillIconName(skill) : 'book'} />
              {skill?.name ?? slug}
            </span>
          );
        })}
      </div>
      <div className="capability-bundle-actions">
        <button
          aria-controls={drawerId}
          aria-expanded={expanded}
          className="capability-bundle-detail-trigger"
          type="button"
          onClick={() => setExpanded((open) => !open)}
        >
          <Icon name="chevron-down" />
          {expanded ? '收起详情' : '展开详情'}
        </button>
        <Button type="primary" loading={busy} disabled={complete && !busy} onClick={onInstall}>
          {complete ? '已启用' : busy ? '配置中...' : partial ? '补齐依赖' : '启用能力包'}
        </Button>
        {installed ? (
          <CapabilityActionMenu
            busy={busy}
            deleteLabel="卸载能力包"
            onDelete={onUninstall}
          />
        ) : null}
      </div>
      <div className="capability-bundle-drawer" id={drawerId} aria-hidden={!expanded}>
        <div className="capability-bundle-detail">
          <section className="capability-bundle-narrative">
            <div className="capability-bundle-detail-kicker">描述与建议</div>
            <section className="capability-bundle-copy-block">
              <strong>任务模板说明</strong>
              <p>{bundle.description || bundle.summary}</p>
            </section>
            {'useWhen' in bundle && bundle.useWhen.length ? (
              <section className="capability-bundle-copy-block">
                <strong>建议使用场景</strong>
                <ul>
                  {bundle.useWhen.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </section>
            ) : null}
            <section className="capability-bundle-copy-block">
              <strong>执行建议</strong>
              <p>{bundleWorkflowText(bundle)}</p>
            </section>
            {'outputs' in bundle && bundle.outputs.length ? (
              <section className="capability-bundle-copy-block">
                <strong>输出要求</strong>
                <ul>
                  {bundle.outputs.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </section>
            ) : null}
          </section>
          <section className="capability-bundle-config">
            <div className="capability-bundle-detail-kicker">配置明细</div>
            <section className="capability-bundle-detail-group">
              <strong>技能 <span>{skills.length}</span></strong>
              <div>
              {skills.map((slug) => {
                const skill = catalogBySlug.get(slug);
                return (
                  <span key={slug} className={skill ? 'is-known' : ''}>
                    <Icon name={skill ? skillIconName(skill) : 'book'} />
                    {skill?.name ?? slug}
                  </span>
                );
              })}
              </div>
            </section>
            <section className="capability-bundle-detail-group">
              <strong>工具 <span>{tools.length}</span></strong>
              <div>
                {tools.map((tool) => (
                  <span key={tool}>
                    <Icon name="tool" />
                    {tool}
                  </span>
                ))}
              </div>
            </section>
            <section className="capability-bundle-detail-group">
              <strong>插件 <span>{plugins.length}</span></strong>
              <div>
                {plugins.length ? plugins.map((plugin) => (
                  <span key={plugin}>
                    <Icon name="grid" />
                    {plugin}
                  </span>
                )) : (
                  <span>
                    <Icon name="grid" />
                    暂无插件依赖
                  </span>
                )}
              </div>
            </section>
          </section>
        </div>
      </div>
    </article>
  );
}

function StoreResourceRow({
  action,
  busyKey,
  extension,
  extensionUnsupported,
  installed,
  registered,
  skill,
  onInstall,
  onOpenExtension,
  onOpenSkill,
  onRegister,
  onToggleSkill,
  onUninstallSkill,
  onUnregister,
}: {
  action: ExtensionAction | SkillAction | null;
  busyKey: string | null;
  extension?: CapabilityExtensionItem;
  extensionUnsupported?: boolean;
  installed?: InstalledAgentSkill;
  registered?: RegisteredAgentExtension;
  skill?: SkillCatalogItem;
  onInstall?: (slug: string) => void;
  onOpenExtension?: (extension: CapabilityExtensionItem) => void;
  onOpenSkill?: (skill: SkillCatalogItem) => void;
  onRegister?: (extension: CapabilityExtensionItem) => void;
  onToggleSkill?: (slug: string, enabled: boolean) => void;
  onUninstallSkill?: (slug: string) => void;
  onUnregister?: (extension: CapabilityExtensionItem) => void;
}) {
  const key = skill?.slug ?? (extension ? extensionKey(extension) : '');
  const busy = busyKey === key;
  const enabled = installed?.enabled !== false;

  return (
    <article className="capability-resource-row">
      <button
        className="capability-resource-main"
        type="button"
        onClick={() => {
          if (skill) onOpenSkill?.(skill);
          if (extension) onOpenExtension?.(extension);
        }}
      >
        <span className={`skill-app-icon ${skill ? `is-${skill.category}` : extension ? `is-${extension.kind}` : ''}`}>
          <Icon name={skill ? skillIconName(skill) : extension ? extensionIconName(extension) : 'book'} />
        </span>
        <span className="capability-resource-copy">
          <span className="capability-resource-title">
            <strong>{skill?.name ?? extension?.name}</strong>
            <Text type="secondary">v{skill?.version ?? extension?.version}</Text>
          </span>
          <span>{compactDescription(skill?.description || skill?.summary || extension?.description || extension?.summary || '', 44)}</span>
        </span>
      </button>
      <div className="capability-resource-meta">
        {skill ? (
          <SourceStatusPill tone={skill.riskLevel === 'low' ? 'blue' : 'warn'}>{riskLabels[skill.riskLevel]}</SourceStatusPill>
        ) : extension?.entry ? (
          <SourceStatusPill>{compactDescription(extension.entry, 18)}</SourceStatusPill>
        ) : null}
      </div>
      <div className="capability-resource-action">
        {skill ? (
          installed ? (
            <>
            <button
              className={enabled ? 'capability-installed-action is-enabled' : 'capability-installed-action is-disabled'}
              type="button"
              disabled={busy}
              onClick={() => onToggleSkill?.(skill.slug, !enabled)}
            >
              {busy && action === 'toggle' ? <Icon name="loader" /> : null}
              {enabled ? '启用中' : '已停用'}
            </button>
            <CapabilityActionMenu
              busy={busy && action === 'uninstall'}
              deleteLabel="卸载技能"
              onDelete={() => onUninstallSkill?.(skill.slug)}
            />
            </>
          ) : (
            <Button size="small" loading={busy && action === 'install'} onClick={() => onInstall?.(skill.slug)}>
              安装
            </Button>
          )
        ) : extension ? (
          registered ? (
            <>
              <CapabilityStatePill tone="green">已注册</CapabilityStatePill>
              <CapabilityActionMenu
                busy={busy && action === 'unregister'}
                deleteLabel="移除扩展"
                onDelete={() => onUnregister?.(extension)}
              />
            </>
          ) : (
            <Button
              size="small"
              loading={busy && action === 'register'}
              disabled={extensionUnsupported && !busy}
              onClick={() => onRegister?.(extension)}
            >
              {extensionUnsupported ? '需重建' : '注册'}
            </Button>
          )
        ) : null}
      </div>
    </article>
  );
}

function StorePanel({
  action,
  busySlug,
  category,
  categoryOptions,
  extensionAction,
  extensionBusyKey,
  extensionUnsupported,
  installedBySlug,
  loading,
  onlyUnjoined,
  onInstall,
  onCategoryChange,
  onOpenExtension,
  onOpenSkill,
  onOnlyUnjoinedChange,
  onRegisterExtension,
  onStoreKindChange,
  onToggleSkill,
  onUninstallSkill,
  onUnregisterExtension,
  registeredByKey,
  searchedExtensions,
  searchedSkills,
  storeKind,
}: {
  action: SkillAction | null;
  busySlug: string | null;
  category: CategoryFilter;
  categoryOptions: CategoryOption[];
  extensionAction: ExtensionAction | null;
  extensionBusyKey: string | null;
  extensionUnsupported: boolean;
  installedBySlug: Map<string, InstalledAgentSkill>;
  loading: boolean;
  onlyUnjoined: boolean;
  onInstall: (slug: string) => void;
  onCategoryChange: (category: CategoryFilter) => void;
  onOpenExtension: (extension: CapabilityExtensionItem) => void;
  onOpenSkill: (skill: SkillCatalogItem) => void;
  onOnlyUnjoinedChange: (enabled: boolean) => void;
  onRegisterExtension: (extension: CapabilityExtensionItem) => void;
  onStoreKindChange: (kind: StoreKind) => void;
  onToggleSkill: (slug: string, enabled: boolean) => void;
  onUninstallSkill: (slug: string) => void;
  onUnregisterExtension: (extension: CapabilityExtensionItem) => void;
  registeredByKey: Map<string, RegisteredAgentExtension>;
  searchedExtensions: CapabilityExtensionItem[];
  searchedSkills: SkillCatalogItem[];
  storeKind: StoreKind;
}) {
  const tools = searchedExtensions.filter((extension) => extension.kind === 'tool');
  const plugins = searchedExtensions.filter((extension) => extension.kind === 'plugin');
  const shownExtensions = storeKind === 'plugins' ? plugins : tools;
  const countByKind: Record<StoreKind, number> = {
    plugins: plugins.length,
    skills: searchedSkills.length,
    tools: tools.length,
  };

  return (
    <div className="capability-store-panel">
      <div className="capability-store-controls">
        <nav className="capability-store-tabs" aria-label="商店资源类型">
          {storeKinds.map((kind) => (
            <button
              className={storeKind === kind.key ? 'is-active' : ''}
              key={kind.key}
              type="button"
              onClick={() => onStoreKindChange(kind.key)}
            >
              {kind.label}
              <span>{countByKind[kind.key]}</span>
            </button>
          ))}
        </nav>
        <CapabilityFilterControls
          category={category}
          categoryOptions={categoryOptions}
          onlyUnjoined={onlyUnjoined}
          onCategoryChange={onCategoryChange}
          onOnlyUnjoinedChange={onOnlyUnjoinedChange}
        />
      </div>
      <div className="capability-list-toolbar">
        <span>资源</span>
        <span>状态</span>
      </div>
      <div className="capability-resource-list" aria-busy={loading}>
        {storeKind === 'skills' ? (
          searchedSkills.length ? searchedSkills.map((skill) => (
            <StoreResourceRow
              action={action}
              busyKey={busySlug}
              installed={installedBySlug.get(skill.slug)}
              key={skill.slug}
              skill={skill}
              onInstall={onInstall}
              onOpenSkill={onOpenSkill}
              onToggleSkill={onToggleSkill}
              onUninstallSkill={onUninstallSkill}
            />
          )) : <Empty description={loading ? '正在加载技能' : '没有找到技能'} />
        ) : shownExtensions.length ? shownExtensions.map((extension) => (
          <StoreResourceRow
            action={extensionAction}
            busyKey={extensionBusyKey}
            extension={extension}
            extensionUnsupported={extensionUnsupported}
            key={extensionKey(extension)}
            registered={registeredByKey.get(extensionKey(extension))}
            onOpenExtension={onOpenExtension}
            onRegister={onRegisterExtension}
            onUnregister={onUnregisterExtension}
          />
        )) : <Empty description={loading ? '正在扫描资源' : '没有找到资源'} />}
      </div>
    </div>
  );
}

function MineEmptyState({ kind }: { kind: 'plugin' | 'tool' }) {
  return (
    <div className="capability-mine-empty">
      <span><Icon name={kind === 'plugin' ? 'grid' : 'tool'} /></span>
      <div>
        <strong>{kind === 'plugin' ? '还没有注册插件' : '还没有注册工具'}</strong>
        <p>{kind === 'plugin' ? '在“来源”中添加 plugin.json，或到商店页注册插件。' : '在“来源”中添加 tool.json，或到商店页注册工具。'}</p>
      </div>
    </div>
  );
}

function SourcesPanel({
  extensions,
  extensionStatusMessage,
  extensionUnsupported,
}: {
  extensions: CapabilityExtensionItem[];
  extensionStatusMessage?: string;
  extensionUnsupported: boolean;
}) {
  const plugins = extensions.filter((extension) => extension.kind === 'plugin');
  const tools = extensions.filter((extension) => extension.kind === 'tool');
  const sourceCards = [
    {
      icon: 'book' as const,
      title: '技能',
      count: '自动扫描',
      path: 'capabilities/skills/<slug>/SKILL.md',
      detail: '可选 skill.json；也可以通过 XUANZHI_SKILL_DIRS 增加扫描目录。',
    },
    {
      icon: 'tool' as const,
      title: '工具',
      count: `${tools.length} 项`,
      path: 'capabilities/tools/<slug>/tool.json',
      detail: '也支持 capability.json 或 README.md 兜底；可通过 XUANZHI_TOOL_DIRS 增加目录。',
    },
    {
      icon: 'grid' as const,
      title: '插件',
      count: `${plugins.length} 项`,
      path: 'capabilities/plugins/<slug>/plugin.json',
      detail: '也支持 capability.json 或 README.md 兜底；可通过 XUANZHI_PLUGIN_DIRS 增加目录。',
    },
    {
      icon: 'grid' as const,
      title: '能力包',
      count: '任务模板',
      path: 'capabilities/bundles/<slug>/bundle.json',
      detail: '安装后会写入 bundles.json，并生成 bundle-<slug> 技能模板供 Agent 自动发现。',
    },
  ];

  return (
    <div className="extension-registry-panel capability-source-panel">
      <div className="extension-howto-band">
        <div>
          <h3>来源目录</h3>
          <p>后端会扫描仓库内置目录、容器目录和环境变量指定目录。新增文件后刷新能力中心即可读取。</p>
        </div>
        <span>{extensionUnsupported ? (extensionStatusMessage || '当前 Agent 容器需重建后才能注册扩展') : <>注册写入 <code>/workspace/config/extensions.json</code></>}</span>
      </div>
      <div className="capability-source-list">
        {sourceCards.map((source) => (
          <article key={source.title}>
            <span><Icon name={source.icon} /> {source.title}</span>
            <div>
              <code>{source.path}</code>
              <p>{source.detail}</p>
            </div>
            <SourceStatusPill tone="blue">{source.count}</SourceStatusPill>
          </article>
        ))}
      </div>
      <div className="capability-source-guide">
        <section>
          <h3>添加资源</h3>
          <ol>
            <li>在对应目录下创建一个以 slug 命名的文件夹。</li>
            <li>技能放 `SKILL.md`，工具放 `tool.json`，插件放 `plugin.json`，能力包放 `bundle.json`。</li>
            <li>回到能力中心点击右上角刷新；工具、插件和能力包随后可注册或安装到当前 Agent。</li>
          </ol>
        </section>
        <section>
          <h3>当前扫描到的扩展</h3>
          <div className="capability-source-mini-list">
            {extensions.length ? extensions.slice(0, 8).map((extension) => (
              <span key={extensionKey(extension)}>
                <Icon name={extensionIconName(extension)} />
                {extension.name}
                <small>{extension.kind === 'plugin' ? '插件' : '工具'}</small>
              </span>
            )) : <p>还没有扫描到工具或插件。</p>}
          </div>
        </section>
      </div>
    </div>
  );
}

export function SkillWorkspacePage({ activeAgentId, activeSection }: { activeAgentId: string; activeSection: CapabilityTab }) {
  const capabilityTab = activeSection;
  const [storeKind, setStoreKind] = useState<StoreKind>('skills');
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [onlyUnjoined, setOnlyUnjoined] = useState(false);
  const [catalog, setCatalog] = useState<SkillCatalogItem[]>([]);
  const [bundles, setBundles] = useState<CapabilityBundleItem[]>([]);
  const [installedBundles, setInstalledBundles] = useState<InstalledAgentBundle[]>([]);
  const [installed, setInstalled] = useState<InstalledAgentSkill[]>([]);
  const [extensions, setExtensions] = useState<CapabilityExtensionItem[]>([]);
  const [registeredExtensions, setRegisteredExtensions] = useState<RegisteredAgentExtension[]>([]);
  const [extensionUnsupported, setExtensionUnsupported] = useState(false);
  const [extensionStatusMessage, setExtensionStatusMessage] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [action, setAction] = useState<SkillAction | null>(null);
  const [extensionBusyKey, setExtensionBusyKey] = useState<string | null>(null);
  const [extensionAction, setExtensionAction] = useState<ExtensionAction | null>(null);
  const [detail, setDetail] = useState<SkillCatalogItem | null>(null);
  const [extensionDetail, setExtensionDetail] = useState<CapabilityExtensionItem | null>(null);

  const installedBySlug = useMemo(
    () => new Map(installed.map((skill) => [skill.slug, skill])),
    [installed],
  );

  const enabledInstalledBySlug = useMemo(
    () => new Map(installed.filter((skill) => skill.enabled !== false).map((skill) => [skill.slug, skill])),
    [installed],
  );

  const registeredExtensionsByKey = useMemo(
    () => new Map(registeredExtensions.map((extension) => [extensionKey(extension), extension])),
    [registeredExtensions],
  );

  const installedBundlesBySlug = useMemo(
    () => new Map(installedBundles.map((bundle) => [bundle.slug, bundle])),
    [installedBundles],
  );

  const searchedCatalog = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return normalized
      ? catalog.filter((skill) => [
        skill.name,
        skill.slug,
        skill.summary,
        skill.description,
        ...skill.tags,
      ].join('\n').toLowerCase().includes(normalized))
      : catalog;
  }, [catalog, query]);

  const searchedExtensions = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return normalized
      ? extensions.filter((extension) => [
        extension.kind,
        extension.name,
        extension.slug,
        extension.summary,
        extension.description,
        extension.entry ?? '',
        ...extension.tags,
      ].join('\n').toLowerCase().includes(normalized))
      : extensions;
  }, [extensions, query]);

  const bundleSource = useMemo<DisplayBundle[]>(
    () => (bundles.length ? bundles : capabilityBundles),
    [bundles],
  );

  const searchedBundles = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return normalized
      ? bundleSource.filter((bundle) => [
        bundle.name,
        bundleSlug(bundle),
        bundle.summary,
        bundle.description,
        bundleCategory(bundle),
        bundleWorkflowText(bundle),
        ...('tags' in bundle ? bundle.tags : []),
        ...('useWhen' in bundle ? bundle.useWhen : []),
        ...('outputs' in bundle ? bundle.outputs : []),
        ...bundleSkillSlugs(bundle),
        ...bundleTools(bundle),
        ...bundlePlugins(bundle),
      ].join('\n').toLowerCase().includes(normalized))
      : bundleSource;
  }, [bundleSource, query]);

  const installedSkills = catalog.filter((skill) => installedBySlug.has(skill.slug));
  const activeTabMeta = capabilityTabs.find((tab) => tab.key === capabilityTab) ?? capabilityTabs[0];
  const pageTitle = activeTabMeta.label;
  const catalogBySlug = useMemo(
    () => new Map(catalog.map((skill) => [skill.slug, skill])),
    [catalog],
  );
  const activeEnabledCount = installed.filter((skill) => skill.enabled !== false).length;
  const registeredTools = registeredExtensions.filter((extension) => extension.kind === 'tool');
  const registeredPlugins = registeredExtensions.filter((extension) => extension.kind === 'plugin');
  const storeSkillsBase = useMemo(
    () => searchedCatalog
      .filter((skill) => categoryMatches(skill.category, categoryFilter))
      .filter((skill) => !onlyUnjoined || !installedBySlug.has(skill.slug)),
    [categoryFilter, installedBySlug, onlyUnjoined, searchedCatalog],
  );

  const storeExtensionsBase = useMemo(
    () => searchedExtensions
      .filter((extension) => categoryMatches(extensionCategory(extension), categoryFilter))
      .filter((extension) => !onlyUnjoined || !registeredExtensionsByKey.has(extensionKey(extension))),
    [categoryFilter, onlyUnjoined, registeredExtensionsByKey, searchedExtensions],
  );

  const displayBundles = useMemo(
    () => searchedBundles
      .filter((bundle) => categoryMatches(bundleCategory(bundle), categoryFilter))
      .filter((bundle) => !onlyUnjoined || !installedBundlesBySlug.has(bundleSlug(bundle))),
    [categoryFilter, installedBundlesBySlug, onlyUnjoined, searchedBundles],
  );

  const storeCategoryOptions = useMemo(() => {
    if (storeKind === 'skills') {
      return buildCategoryOptions(searchedCatalog, (skill) => skill.category);
    }
    const extensionsForKind = searchedExtensions.filter((extension) => extension.kind === (storeKind === 'plugins' ? 'plugin' : 'tool'));
    return buildCategoryOptions(extensionsForKind, extensionCategory);
  }, [searchedCatalog, searchedExtensions, storeKind]);

  const bundleCategoryOptions = useMemo(
    () => buildCategoryOptions(searchedBundles, bundleCategory),
    [searchedBundles],
  );

  const activeCategoryOptions = capabilityTab === 'packs' ? bundleCategoryOptions : storeCategoryOptions;

  useEffect(() => {
    setCategoryFilter('all');
  }, [capabilityTab, storeKind]);

  useEffect(() => {
    if (categoryFilter !== 'all' && !activeCategoryOptions.some((option) => option.key === categoryFilter)) {
      setCategoryFilter('all');
    }
  }, [activeCategoryOptions, categoryFilter]);

  async function refresh() {
    setLoading(true);
    try {
      const [catalogResult, extensionResult] = await Promise.all([
        listSkillCatalog(),
        listCapabilityExtensions(),
      ]);
      setCatalog(catalogResult.results);
      setExtensions(extensionResult.results ?? []);

      const bundleResult = await listCapabilityBundles();
      setBundles(bundleResult.results ?? []);

      const [installedResult, registeredResult, installedBundleResult] = await Promise.allSettled([
        listAgentSkills(activeAgentId),
        listAgentExtensions(activeAgentId),
        listAgentBundles(activeAgentId),
      ]);
      if (installedResult.status === 'fulfilled') {
        setInstalled(installedResult.value.skills ?? []);
      }
      if (registeredResult.status === 'fulfilled') {
        setRegisteredExtensions(registeredResult.value.extensions ?? []);
        setExtensionUnsupported(Boolean(registeredResult.value.unsupported));
        setExtensionStatusMessage(registeredResult.value.message);
      }
      if (installedBundleResult.status === 'fulfilled') {
        setInstalledBundles(installedBundleResult.value.bundles ?? []);
      }
      if (installedResult.status === 'rejected') {
        toast.warning('当前 Agent 容器技能状态暂时不可读，目录仍可浏览');
      }
      if (registeredResult.status === 'rejected') {
        setExtensionUnsupported(true);
        setExtensionStatusMessage('当前 Agent 容器扩展状态暂时不可读，目录仍可浏览');
      }
      if (installedBundleResult.status === 'rejected') {
        setInstalledBundles([]);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载能力配置失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [activeAgentId]);

  async function openDetail(skill: SkillCatalogItem) {
    setDetail(skill);
    try {
      const next = await getSkillCatalogItem(skill.slug);
      setDetail(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载技能详情失败');
    }
  }

  async function install(slug: string) {
    setBusySlug(slug);
    setAction('install');
    try {
      const result = await installAgentSkill(activeAgentId, slug);
      setInstalled((items) => result.skills ?? upsertByKey(items, result.installed, (skill) => skill.slug));
      toast.warning('技能已安装，下一轮对话即可使用');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '安装技能失败');
    } finally {
      setBusySlug(null);
      setAction(null);
    }
  }

  async function installMany(slugs: string[]) {
    const missing = slugs.filter((slug) => !installedBySlug.has(slug));
    if (!missing.length) {
      toast.warning('这个能力组已经安装完整');
      return;
    }

    setAction('bundle');
    try {
      let nextInstalled = installed;
      for (const slug of missing) {
        setBusySlug(slug);
        const result = await installAgentSkill(activeAgentId, slug);
        nextInstalled = result.skills ?? upsertByKey(nextInstalled, result.installed, (skill) => skill.slug);
        setInstalled(nextInstalled);
      }
      toast.warning(`能力组已安装，跳过 ${slugs.length - missing.length} 个已安装能力`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '安装能力组失败');
    } finally {
      setBusySlug(null);
      setAction(null);
    }
  }

  async function installBundle(bundle: CapabilityBundleItem) {
    setBusySlug(bundle.slug);
    setAction('bundle');
    try {
      const result = await installAgentBundle(activeAgentId, bundle.slug);
      setInstalledBundles((items) => result.bundles ?? upsertByKey(items, result.installed, (item) => item.slug));
      setInstalled((items) => {
        if (result.skills) return result.skills;
        let nextItems = upsertByKey(
          items,
          result.installedTemplateSkill ?? result.installedSkill,
          (skill) => skill.slug,
        );
        nextItems = upsertManyByKey(nextItems, result.installedSkills, (skill) => skill.slug);
        return nextItems;
      });
      setRegisteredExtensions((items) => result.extensions ?? upsertManyByKey(items, result.registeredExtensions, extensionKey));
      toast.warning(bundleInstallMessage(result));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '安装能力包失败');
    } finally {
      setBusySlug(null);
      setAction(null);
    }
  }

  async function uninstallBundle(slug: string) {
    setBusySlug(slug);
    setAction('uninstall-bundle');
    try {
      const result = await uninstallAgentBundle(activeAgentId, slug);
      setInstalledBundles((items) => result.bundles ?? items.filter((item) => item.slug !== slug));
      setInstalled((items) => {
        const removedSlug = result.removedSkill?.slug ?? `bundle-${slug}`;
        return items.filter((item) => item.slug !== removedSlug);
      });
      toast.warning('能力包已卸载，依赖能力仍保留，可单独移除');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '卸载能力包失败');
    } finally {
      setBusySlug(null);
      setAction(null);
    }
  }

  async function toggle(slug: string, enabled: boolean) {
    setBusySlug(slug);
    setAction('toggle');
    try {
      const result = await updateAgentSkill(activeAgentId, slug, enabled);
      setInstalled((items) => items.map((item) => (item.slug === slug ? result.skill : item)));
      toast.warning(enabled ? '技能已启用' : '技能已停用');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '更新技能失败');
    } finally {
      setBusySlug(null);
      setAction(null);
    }
  }

  async function uninstall(slug: string) {
    setBusySlug(slug);
    setAction('uninstall');
    try {
      const result = await uninstallAgentSkill(activeAgentId, slug);
      setInstalled((items) => result.skills ?? items.filter((item) => item.slug !== slug));
      toast.warning('技能已卸载');
      setDetail((current) => (current?.slug === slug ? null : current));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '卸载技能失败');
    } finally {
      setBusySlug(null);
      setAction(null);
    }
  }

  async function registerExtension(extension: CapabilityExtensionItem) {
    const key = extensionKey(extension);
    if (extensionUnsupported) {
      toast.warning(extensionStatusMessage || '当前 Agent 容器需重建后才能注册扩展');
      return;
    }
    if (registeredExtensionsByKey.has(key)) {
      toast.warning('这个扩展已经注册到当前 Agent');
      return;
    }

    setExtensionBusyKey(key);
    setExtensionAction('register');
    try {
      const result = await registerAgentExtension(activeAgentId, extension);
      setRegisteredExtensions((items) => result.extensions ?? upsertByKey(items, result.registered, extensionKey));
      toast.warning('扩展已注册，后续运行时可读取配置');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '注册扩展失败');
    } finally {
      setExtensionBusyKey(null);
      setExtensionAction(null);
    }
  }

  async function unregisterExtension(extension: CapabilityExtensionItem) {
    const key = extensionKey(extension);
    setExtensionBusyKey(key);
    setExtensionAction('unregister');
    try {
      const result = await unregisterAgentExtension(activeAgentId, extension);
      setRegisteredExtensions((items) => result.extensions ?? items.filter((item) => extensionKey(item) !== key));
      toast.warning('扩展已移除');
      setExtensionDetail((current) => (current && extensionKey(current) === key ? null : current));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '移除扩展失败');
    } finally {
      setExtensionBusyKey(null);
      setExtensionAction(null);
    }
  }

  return (
    <section className="skill-workspace-page">
      <div className="skill-page-actions">
        <button type="button" aria-label="刷新" onClick={() => void refresh()}>
          <Icon name="loader" />
        </button>
      </div>

      <div className="skill-workspace-center">
        <header className="skill-workspace-header">
          <div className="skill-title-row">
            <div>
              <h1>{pageTitle}</h1>
              <p>{pageSubtitles[capabilityTab]}</p>
            </div>
          </div>
          <label className="skill-search">
            <Icon name="search" />
            <input
              value={query}
              placeholder="搜索资源"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void refresh();
              }}
            />
          </label>
        </header>

        {capabilityTab === 'store' ? (
          <StorePanel
            action={action}
            busySlug={busySlug}
            category={categoryFilter}
            categoryOptions={storeCategoryOptions}
            extensionAction={extensionAction}
            extensionBusyKey={extensionBusyKey}
            extensionUnsupported={extensionUnsupported}
            installedBySlug={installedBySlug}
            loading={loading}
            onlyUnjoined={onlyUnjoined}
            registeredByKey={registeredExtensionsByKey}
            searchedExtensions={storeExtensionsBase}
            searchedSkills={storeSkillsBase}
            storeKind={storeKind}
            onCategoryChange={setCategoryFilter}
            onInstall={(slug) => void install(slug)}
            onOpenExtension={setExtensionDetail}
            onOpenSkill={(skill) => void openDetail(skill)}
            onOnlyUnjoinedChange={setOnlyUnjoined}
            onRegisterExtension={(extension) => void registerExtension(extension)}
            onStoreKindChange={setStoreKind}
            onToggleSkill={(slug, enabled) => void toggle(slug, enabled)}
            onUninstallSkill={(slug) => void uninstall(slug)}
            onUnregisterExtension={(extension) => void unregisterExtension(extension)}
          />
        ) : capabilityTab === 'packs' ? (
          <div className="capability-bundle-panel">
            <div className="capability-bundle-toolbar">
              <CapabilityFilterControls
                category={categoryFilter}
                categoryOptions={bundleCategoryOptions}
                onlyUnjoined={onlyUnjoined}
                onCategoryChange={setCategoryFilter}
                onOnlyUnjoinedChange={setOnlyUnjoined}
              />
            </div>
            <div className="capability-bundle-grid">
              {displayBundles.length ? displayBundles.map((bundle) => {
                const slug = bundleSlug(bundle);
                const skillSlugs = bundleSkillSlugs(bundle);
                const catalogBundle = 'dependencies' in bundle ? bundle : undefined;
                return (
                  <CapabilityBundleCard
                    bundle={bundle}
                    catalogBySlug={catalogBySlug}
                    busy={(action === 'bundle' && (busySlug === slug || skillSlugs.includes(busySlug ?? '')))
                      || (action === 'uninstall-bundle' && busySlug === slug)}
                    installed={installedBundlesBySlug.get(slug)}
                    installedCount={skillSlugs.filter((skillSlug) => enabledInstalledBySlug.has(skillSlug)).length}
                    key={slug}
                    registeredByKey={registeredExtensionsByKey}
                    total={skillSlugs.length}
                    onInstall={() => catalogBundle ? void installBundle(catalogBundle) : void installMany(skillSlugs)}
                    onUninstall={() => void uninstallBundle(slug)}
                  />
                );
              }) : <Empty description={loading ? '正在加载能力包' : '没有找到能力包'} />}
            </div>
          </div>
        ) : capabilityTab === 'mine' ? (
          <div className="capability-mine-panel">
            <div className="my-capability-summary">
              <span><strong>{installedSkills.length + registeredExtensions.length + installedBundles.length}</strong> 已配置</span>
              <span><strong>{activeEnabledCount + registeredExtensions.length + installedBundles.length}</strong> 启用中</span>
              <span><strong>{extensionUnsupported ? 1 : 0}</strong> 需处理</span>
            </div>
            <div className="capability-mine-layout">
              <section className="capability-mine-section">
                <header className="capability-mine-section-head">
                  <div>
                    <h3>能力包 <span>{installedBundles.length}</span></h3>
                    <p>任务模板会作为生成技能进入 Agent 上下文，用来按场景组合相关能力。</p>
                  </div>
                </header>
                <div className="capability-resource-list">
                  {installedBundles.length ? installedBundles.map((bundle) => (
                    <article className="capability-resource-row" key={bundle.slug}>
                      <span className="capability-resource-main">
                        <span className="skill-app-icon is-bundle"><Icon name="grid" /></span>
                        <span className="capability-resource-copy">
                          <span className="capability-resource-title">
                            <strong>{bundle.name}</strong>
                            <Text type="secondary">v{bundle.version}</Text>
                          </span>
                          <span>{compactDescription(bundle.summary || bundle.description, 44)}</span>
                        </span>
                      </span>
                      <div className="capability-resource-meta">
                        <SourceStatusPill>bundle-{bundle.slug}</SourceStatusPill>
                      </div>
                      <div className="capability-resource-action">
                        <CapabilityStatePill tone="green">已安装</CapabilityStatePill>
                        <CapabilityActionMenu
                          busy={busySlug === bundle.slug && action === 'uninstall-bundle'}
                          deleteLabel="卸载能力包"
                          onDelete={() => void uninstallBundle(bundle.slug)}
                        />
                      </div>
                    </article>
                  )) : <Empty description="还没有安装能力包" />}
                </div>
              </section>
              <section className="capability-mine-section is-primary">
                <header className="capability-mine-section-head">
                  <div>
                    <h3>技能 <span>{installedSkills.length}</span></h3>
                    <p>当前 Agent 会在对话中读取这些技能说明。</p>
                  </div>
                </header>
                <div className="capability-resource-list">
                  {installedSkills.length ? installedSkills.map((skill) => (
                    <StoreResourceRow
                      action={action}
                      busyKey={busySlug}
                      installed={installedBySlug.get(skill.slug)}
                      key={skill.slug}
                      skill={skill}
                      onOpenSkill={(item) => void openDetail(item)}
                      onToggleSkill={(slug, enabled) => void toggle(slug, enabled)}
                      onUninstallSkill={(slug) => void uninstall(slug)}
                    />
                  )) : <Empty description="还没有安装技能" />}
                </div>
              </section>
              <section className="capability-mine-section">
                <header className="capability-mine-section-head">
                  <div>
                    <h3>工具 <span>{registeredTools.length}</span></h3>
                    <p>可被 Agent 调用的外部动作与连接器。</p>
                  </div>
                </header>
                <div className="capability-resource-list">
                  {registeredTools.length ? registeredTools.map((extension) => (
                    <StoreResourceRow
                      action={extensionAction}
                      busyKey={extensionBusyKey}
                      extension={extension}
                      key={extensionKey(extension)}
                      registered={extension}
                      onOpenExtension={setExtensionDetail}
                      onUnregister={(item) => void unregisterExtension(item)}
                    />
                  )) : <MineEmptyState kind="tool" />}
                </div>
              </section>
              <section className="capability-mine-section">
                <header className="capability-mine-section-head">
                  <div>
                    <h3>插件 <span>{registeredPlugins.length}</span></h3>
                    <p>扩展工作区、文件与运行时能力的插件。</p>
                  </div>
                </header>
                <div className="capability-resource-list">
                  {registeredPlugins.length ? registeredPlugins.map((extension) => (
                    <StoreResourceRow
                      action={extensionAction}
                      busyKey={extensionBusyKey}
                      extension={extension}
                      key={extensionKey(extension)}
                      registered={extension}
                      onOpenExtension={setExtensionDetail}
                      onUnregister={(item) => void unregisterExtension(item)}
                    />
                  )) : <MineEmptyState kind="plugin" />}
                </div>
              </section>
            </div>
          </div>
        ) : (
          <SourcesPanel
            extensionStatusMessage={extensionStatusMessage}
            extensionUnsupported={extensionUnsupported}
            extensions={extensions}
          />
        )}
      </div>

      <SkillDetailOverlay
        action={action}
        busySlug={busySlug}
        detail={detail}
        installed={detail ? installedBySlug.get(detail.slug) : undefined}
        onClose={() => setDetail(null)}
        onInstall={(slug) => void install(slug)}
        onToggle={(slug, enabled) => void toggle(slug, enabled)}
        onUninstall={(slug) => void uninstall(slug)}
      />
      <ExtensionDetailOverlay
        action={extensionAction}
        busyKey={extensionBusyKey}
        detail={extensionDetail}
        extensionUnsupported={extensionUnsupported}
        registered={extensionDetail ? registeredExtensionsByKey.get(extensionKey(extensionDetail)) : undefined}
        onClose={() => setExtensionDetail(null)}
        onRegister={(extension) => void registerExtension(extension)}
        onUnregister={(extension) => void unregisterExtension(extension)}
      />
    </section>
  );
}
