import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import {
  getSkillCatalogItem,
  installAgentSkill,
  listAgentSkills,
  listSkillCatalog,
  uninstallAgentSkill,
  updateAgentSkill,
  type InstalledAgentSkill,
  type SkillCatalogItem,
} from '../../services/agentApi';
import { Button, Empty, Text, toast } from '../ui';
import { Icon } from '../ui/icons';

type CapabilityTab = 'discover' | 'installed' | 'packs' | 'extensions';
type SkillAction = 'bundle' | 'install' | 'toggle' | 'uninstall';

type CapabilityBundle = {
  id: string;
  name: string;
  summary: string;
  description: string;
  skillSlugs: string[];
  tools: string[];
  instruction: string;
};

const categoryLabels: Record<string, string> = {
  bundle: '能力组',
  crypto: '安全',
  data: '数据',
  development: '开发',
  document: '文档',
  email: '邮件',
  productivity: '效率',
  research: '科研',
};

const categoryIcons: Record<string, 'book' | 'database' | 'file-text' | 'grid' | 'lock' | 'mail' | 'table' | 'tool'> = {
  bundle: 'grid',
  crypto: 'lock',
  data: 'table',
  development: 'tool',
  document: 'file-text',
  email: 'mail',
  productivity: 'tool',
  research: 'book',
};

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
  icon: 'book' | 'check-circle' | 'grid' | 'tool';
}> = [
  {
    key: 'discover',
    label: '发现能力',
    summary: '浏览可安装的单项技能',
    icon: 'book',
  },
  {
    key: 'packs',
    label: '任务包',
    summary: '为复杂任务一键装齐能力',
    icon: 'grid',
  },
  {
    key: 'installed',
    label: '已安装',
    summary: '查看、停用或卸载当前 Agent 的能力',
    icon: 'check-circle',
  },
  {
    key: 'extensions',
    label: '扩展接口',
    summary: '后续管理插件、工具和连接器',
    icon: 'tool',
  },
];

const capabilityBundles: CapabilityBundle[] = [
  {
    id: 'research-report-suite',
    name: '科研报告工作流',
    summary: '阅读论文、解析 PDF、分析表格，并产出可复核报告。',
    description: '适合论文调研、项目立项、技术路线比较和组会汇报准备。',
    skillSlugs: ['complex-task-orchestrator', 'paper-reading-assistant', 'pdf-document-digest', 'data-table-analyst'],
    tools: ['file.read', 'pdf.extract', 'table.profile', 'workspace.write'],
    instruction: [
      '使用顺序：先用 PDF 文档解析建立材料目录，再用论文阅读助手提炼研究问题和方法，最后用数据表分析检查实验或业务表格。',
      '输出要求：把结论分成事实、推断、风险和待确认问题；引用文件名或章节来源；不要把不确定内容写成确定结论。',
    ].join('\n'),
  },
  {
    id: 'developer-delivery-suite',
    name: '开发交付工作流',
    summary: '审查代码、分析资料、整理结论，帮助复杂开发任务闭环。',
    description: '适合功能实现、Bug 排查、代码评审、技术方案沉淀。',
    skillSlugs: ['complex-task-orchestrator', 'code-review-companion', 'pdf-document-digest', 'data-table-analyst'],
    tools: ['workspace.read', 'file.read', 'table.profile', 'agent.context'],
    instruction: [
      '使用顺序：先读取需求和现有文档，再做代码审查，最后把缺陷、改动建议和测试计划整理为可执行清单。',
      '输出要求：优先报告真实风险；每个结论都说明依据；涉及修改时给出验证方式。',
    ].join('\n'),
  },
  {
    id: 'secure-communication-suite',
    name: '安全沟通工作流',
    summary: '处理邮件、识别敏感材料、审查风险回复。',
    description: '适合安全场景下的邮件处理、材料初筛、外部沟通草稿。',
    skillSlugs: ['complex-task-orchestrator', 'email-drafting-assistant', 'crypto-material-triage', 'code-review-companion'],
    tools: ['mail.read', 'mail.search', 'mail.send', 'workspace.read'],
    instruction: [
      '使用顺序：先判断材料是否敏感，再整理邮件来意和待办，最后生成需要用户确认的回复草稿。',
      '输出要求：发送前必须让用户确认收件人、主题、正文和附件；不要泄露密钥、令牌或未授权材料。',
    ].join('\n'),
  },
];

function readableCategory(category: string) {
  return categoryLabels[category] ?? category;
}

function skillIconName(skill: Pick<SkillCatalogItem, 'category'>) {
  return categoryIcons[skill.category] ?? 'tool';
}

function renderSkillText(content: string) {
  return content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (line.startsWith('- ')) {
        return <li key={line}>{line.slice(2)}</li>;
      }
      if (/^\d+\.\s/.test(line)) {
        return <li key={line}>{line.replace(/^\d+\.\s/, '')}</li>;
      }
      return <p key={line}>{line}</p>;
    });
}

function DetailSection({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="skill-floating-section">
      <h3>{title}</h3>
      <div className="skill-floating-section-body">{children}</div>
    </section>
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
  const installedPath = `/workspace/skills/${detail.slug}/SKILL.md`;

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
          <p>{detail.markdownOverview || detail.description || detail.summary}</p>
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

          {detail.markdownSections?.slice(0, 4).map((section) => (
            <DetailSection key={section.title} title={section.title}>
              {renderSkillText(section.content)}
            </DetailSection>
          ))}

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
            <p className="skill-muted">写入当前 Agent 容器后，下一轮对话会自动读取已启用技能。</p>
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
            <Button type="default" onClick={() => toast.warning('SKILL.md 预览会在文件扫描版技能商店中展开')}>
              预览 SKILL.md
            </Button>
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

function CapabilityBundleCard({
  bundle,
  busy,
  installedCount,
  total,
  onInstall,
}: {
  bundle: CapabilityBundle;
  busy: boolean;
  installedCount: number;
  total: number;
  onInstall: () => void;
}) {
  const complete = installedCount === total;
  return (
    <article className="capability-bundle-card">
      <div className="capability-bundle-head">
        <span className="capability-bundle-icon"><Icon name="grid" /></span>
        <div>
          <h3>{bundle.name}</h3>
          <p>{bundle.summary}</p>
        </div>
      </div>
      <p className="capability-bundle-description">{bundle.description}</p>
      <div className="capability-bundle-meter">
        <span>{installedCount}/{total} 已安装</span>
        <div><i style={{ width: `${total ? (installedCount / total) * 100 : 0}%` }} /></div>
      </div>
      <div className="skill-chip-row">
        {bundle.tools.slice(0, 5).map((tool) => <span key={tool}>{tool}</span>)}
      </div>
      <div className="capability-bundle-instruction">
        <strong>Agent 使用说明</strong>
        <p>{bundle.instruction}</p>
      </div>
      <Button type="primary" loading={busy} disabled={complete && !busy} onClick={onInstall}>
        {complete ? '已安装完成' : busy ? '正在安装能力组...' : '一键安装能力组'}
      </Button>
    </article>
  );
}

export function SkillWorkspacePage({ activeAgentId }: { activeAgentId: string }) {
  const [capabilityTab, setCapabilityTab] = useState<CapabilityTab>('discover');
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<SkillCatalogItem[]>([]);
  const [installed, setInstalled] = useState<InstalledAgentSkill[]>([]);
  const [loading, setLoading] = useState(true);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [action, setAction] = useState<SkillAction | null>(null);
  const [detail, setDetail] = useState<SkillCatalogItem | null>(null);

  const installedBySlug = useMemo(
    () => new Map(installed.map((skill) => [skill.slug, skill])),
    [installed],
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

  const installedSkills = catalog.filter((skill) => installedBySlug.has(skill.slug));
  const recommendedSkills = catalog.filter((skill) => !installedBySlug.has(skill.slug));
  const shownSkills = capabilityTab === 'installed'
    ? searchedCatalog.filter((skill) => installedBySlug.has(skill.slug))
    : searchedCatalog;
  const activeTabMeta = capabilityTabs.find((tab) => tab.key === capabilityTab) ?? capabilityTabs[0];

  async function refresh() {
    setLoading(true);
    try {
      const [catalogResult, installedResult] = await Promise.all([
        listSkillCatalog(query),
        listAgentSkills(activeAgentId),
      ]);
      setCatalog(catalogResult.results);
      setInstalled(installedResult.skills ?? []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载技能失败');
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
      setInstalled(result.skills ?? [result.installed]);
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
        nextInstalled = result.skills ?? [result.installed];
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
      setInstalled(result.skills ?? []);
      toast.warning('技能已卸载');
      setDetail((current) => (current?.slug === slug ? null : current));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '卸载技能失败');
    } finally {
      setBusySlug(null);
      setAction(null);
    }
  }

  return (
    <section className="skill-workspace-page">
      <div className="skill-page-actions">
        <button type="button" aria-label="刷新" onClick={() => void refresh()}>
          <Icon name="loader" />
        </button>
        <button type="button" aria-label="设置">
          <Icon name="settings" />
        </button>
        <button type="button" aria-label="添加">
          <Icon name="plus" />
        </button>
      </div>

      <div className="skill-workspace-center">
        <header className="skill-workspace-header">
          <div className="skill-title-row">
            <div>
              <span className="skill-workspace-kicker">Capabilities</span>
              <h1>能力中心</h1>
              <p>为当前 Agent 安装能力、组合任务包，并管理后续可调用的插件与工具。</p>
            </div>
          </div>
          <label className="skill-search">
            <Icon name="search" />
            <input
              value={query}
              placeholder="搜索能力、任务或关键词"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void refresh();
              }}
            />
          </label>
        </header>

        <nav className="capability-mode-grid" aria-label="能力中心导航">
          {capabilityTabs.map((tab) => (
            <button
              className={capabilityTab === tab.key ? 'capability-mode-card is-active' : 'capability-mode-card'}
              key={tab.key}
              type="button"
              onClick={() => setCapabilityTab(tab.key)}
            >
              <span className="capability-mode-icon"><Icon name={tab.icon} /></span>
              <span>
                <strong>{tab.label}</strong>
                <small>{tab.summary}</small>
              </span>
            </button>
          ))}
        </nav>

        <div className="capability-section-bar">
          <div>
            <h2>{activeTabMeta.label}</h2>
            <p>{activeTabMeta.summary}</p>
          </div>
          <div className="capability-stat-row" aria-label="能力统计">
            <span><strong>{catalog.length}</strong> 可用</span>
            <span><strong>{installedSkills.length}</strong> 已安装</span>
            <span><strong>{capabilityBundles.length}</strong> 任务包</span>
          </div>
        </div>

        {capabilityTab === 'discover' || capabilityTab === 'installed' ? (
          <>
            {capabilityTab === 'installed' ? (
              <div className="my-capability-summary">
                <span><strong>{installedSkills.length}</strong> 个技能已安装</span>
                <span><strong>{installed.filter((skill) => skill.enabled !== false).length}</strong> 个正在启用</span>
                <span><strong>{capabilityBundles.filter((bundle) => bundle.skillSlugs.every((slug) => installedBySlug.has(slug))).length}</strong> 个能力组已完整</span>
              </div>
            ) : (
              <div className="capability-discover-note">
                <span><Icon name="bulb" /> 已安装项会显示状态，未安装项可以直接加入当前 Agent。</span>
                <strong>{recommendedSkills.length} 个可继续安装</strong>
              </div>
            )}

            <div className="skill-list" aria-busy={loading}>
              {shownSkills.length ? shownSkills.map((skill) => {
                const current = installedBySlug.get(skill.slug);
                const isInstalled = Boolean(current);
                const enabled = current?.enabled !== false;
                const isBusy = busySlug === skill.slug;
                return (
                  <article className="skill-list-item" key={skill.slug}>
                    <button className="skill-list-main" type="button" onClick={() => void openDetail(skill)}>
                      <span className={`skill-app-icon is-${skill.category}`}>
                        <Icon name={skillIconName(skill)} />
                      </span>
                      <span className="skill-list-copy">
                        <span className="skill-list-title">
                          <strong>{skill.name}</strong>
                          <Text type="secondary">v{skill.version}</Text>
                        </span>
                        <span className="skill-list-description">{skill.description || skill.summary}</span>
                      </span>
                    </button>
                    <div className="skill-list-actions">
                      <span className={`skill-risk is-${skill.riskLevel}`}>{riskLabels[skill.riskLevel]}</span>
                      {isInstalled ? (
                        <button
                          className="skill-list-status"
                          type="button"
                          disabled={isBusy}
                          onClick={() => void toggle(skill.slug, !enabled)}
                        >
                          {isBusy && action === 'toggle' ? <Icon name="loader" /> : <Icon name={enabled ? 'check' : 'circle'} />}
                        </button>
                      ) : (
                        <Button size="small" loading={isBusy && action === 'install'} onClick={() => void install(skill.slug)}>
                          安装
                        </Button>
                      )}
                    </div>
                  </article>
                );
              }) : (
                <Empty description={loading ? '正在加载能力' : capabilityTab === 'installed' ? '还没有安装能力' : '没有找到匹配的能力'} />
              )}
            </div>
          </>
        ) : capabilityTab === 'packs' ? (
          <div className="capability-bundle-grid">
            {capabilityBundles.map((bundle) => (
              <CapabilityBundleCard
                bundle={bundle}
                busy={action === 'bundle' && bundle.skillSlugs.includes(busySlug ?? '')}
                installedCount={bundle.skillSlugs.filter((slug) => installedBySlug.has(slug)).length}
                key={bundle.id}
                total={bundle.skillSlugs.length}
                onInstall={() => void installMany(bundle.skillSlugs)}
              />
            ))}
          </div>
        ) : (
          <div className="skill-placeholder-panel">
            <Icon name="tool" />
            <h2>插件与工具接口</h2>
            <p>这里会集中管理插件包、工具权限和外部连接器。它们不再拆成两个空页面，避免用户在没有内容的入口之间来回跳转。</p>
          </div>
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
    </section>
  );
}
