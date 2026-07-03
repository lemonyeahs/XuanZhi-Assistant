import { useEffect, useMemo, useState } from 'react';

import {
  getSkillCatalogItem,
  installAgentSkill,
  listAgentSkills,
  listSkillCatalog,
  updateAgentSkill,
  type InstalledAgentSkill,
  type SkillCatalogItem,
} from '../../services/agentApi';
import { Button, Empty, Modal, Text, toast } from '../ui';
import { Icon } from '../ui/icons';

type SkillTab = 'store' | 'mine';

const categoryLabels: Record<string, string> = {
  crypto: '密码学',
  research: '研究',
  email: '邮箱',
  productivity: '效率',
};

const riskLabels: Record<SkillCatalogItem['riskLevel'], string> = {
  low: '低风险',
  medium: '需确认',
  high: '高风险',
};

function skillIconName(skill: Pick<SkillCatalogItem, 'category'>) {
  if (skill.category === 'email') return 'mail';
  if (skill.category === 'research') return 'book';
  if (skill.category === 'crypto') return 'lock';
  return 'tool';
}

function readableCategory(category: string) {
  return categoryLabels[category] ?? category;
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

function SkillDetailModal({
  busySlug,
  detail,
  installed,
  onClose,
  onInstall,
  onToggle,
}: {
  busySlug: string | null;
  detail: SkillCatalogItem | null;
  installed?: InstalledAgentSkill;
  onClose: () => void;
  onInstall: (slug: string) => void;
  onToggle: (slug: string, enabled: boolean) => void;
}) {
  const enabled = installed?.enabled !== false;
  const busy = detail ? busySlug === detail.slug : false;

  return (
    <Modal
      centered
      className="skill-detail-modal"
      open={Boolean(detail)}
      title={null}
      width={760}
      onCancel={onClose}
      footer={detail ? (
        <div className="skill-detail-footer">
          {installed ? (
            <>
              <Button
                type="text"
                danger
                disabled={busy}
                onClick={() => onToggle(detail.slug, false)}
              >
                停用
              </Button>
              <Button
                type="primary"
                loading={busy}
                onClick={() => onToggle(detail.slug, !enabled)}
              >
                {enabled ? '已启用' : '启用'}
              </Button>
            </>
          ) : (
            <Button type="primary" loading={busy} onClick={() => onInstall(detail.slug)}>
              安装到当前 Agent
            </Button>
          )}
        </div>
      ) : null}
    >
      {detail ? (
        <div className="skill-detail">
          <div className="skill-detail-heading">
            <span className={`skill-app-icon is-${detail.category}`}>
              <Icon name={skillIconName(detail)} />
            </span>
            <div>
              <h2>{detail.name}</h2>
              <p>{detail.markdownOverview || detail.description || detail.summary}</p>
            </div>
          </div>

          <div className="skill-detail-meta">
            <span>{readableCategory(detail.category)}</span>
            <span>v{detail.version}</span>
            <span className={`skill-risk is-${detail.riskLevel}`}>{riskLabels[detail.riskLevel]}</span>
            {installed ? (
              <span className={enabled ? 'skill-state is-on' : 'skill-state'}>
                {enabled ? '已启用' : '已停用'}
              </span>
            ) : null}
          </div>

          <div className="skill-detail-scroll">
            <section>
              <h3>简介</h3>
              <p>{detail.description}</p>
            </section>
            {detail.markdownSections?.map((section) => (
              <section key={section.title}>
                <h3>{section.title}</h3>
                <div className="skill-detail-section-body">
                  {renderSkillText(section.content)}
                </div>
              </section>
            ))}
            <section>
              <h3>标签</h3>
              <div className="skill-store-tags">
                {detail.tags.map((tag) => <span key={tag}>{tag}</span>)}
              </div>
            </section>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function SkillWorkspacePage({ activeAgentId }: { activeAgentId: string }) {
  const [tab, setTab] = useState<SkillTab>('store');
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<SkillCatalogItem[]>([]);
  const [installed, setInstalled] = useState<InstalledAgentSkill[]>([]);
  const [loading, setLoading] = useState(true);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<SkillCatalogItem | null>(null);

  const installedBySlug = useMemo(
    () => new Map(installed.map((skill) => [skill.slug, skill])),
    [installed],
  );

  const filteredCatalog = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return catalog;
    return catalog.filter((skill) => [
      skill.name,
      skill.slug,
      skill.summary,
      skill.description,
      ...skill.tags,
    ].join('\n').toLowerCase().includes(normalized));
  }, [catalog, query]);

  const shownSkills = tab === 'store'
    ? filteredCatalog
    : filteredCatalog.filter((skill) => installedBySlug.has(skill.slug));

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
    try {
      const result = await installAgentSkill(activeAgentId, slug);
      setInstalled(result.skills ?? [result.installed]);
      toast.warning('技能已安装到当前 Agent');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '安装技能失败');
    } finally {
      setBusySlug(null);
    }
  }

  async function toggle(slug: string, enabled: boolean) {
    setBusySlug(slug);
    try {
      const result = await updateAgentSkill(activeAgentId, slug, enabled);
      setInstalled((items) => items.map((item) => (item.slug === slug ? result.skill : item)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '更新技能失败');
    } finally {
      setBusySlug(null);
    }
  }

  return (
    <section className="skill-workspace-page">
      <header className="skill-workspace-header">
        <div>
          <span className="skill-workspace-kicker">Skills</span>
          <h1>技能</h1>
          <p>通过任务专用技能扩展当前 Agent 的能力，已安装技能只作用于这个账号自己的工作区。</p>
        </div>
        <div className="skill-workspace-actions">
          <label>
            <Icon name="search" />
            <input
              value={query}
              placeholder="搜索技能"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void refresh();
              }}
            />
          </label>
          <Button loading={loading} shape="circle" icon={<Icon name="loader" />} aria-label="刷新技能" onClick={() => void refresh()} />
        </div>
      </header>

      <div className="skill-workspace-tabs">
        <button className={tab === 'store' ? 'is-active' : ''} type="button" onClick={() => setTab('store')}>
          商店
        </button>
        <button className={tab === 'mine' ? 'is-active' : ''} type="button" onClick={() => setTab('mine')}>
          我的
          <span>{installed.length}</span>
        </button>
      </div>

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
                  <span className="skill-list-tags">
                    <span>{readableCategory(skill.category)}</span>
                    {skill.tags.slice(0, 3).map((tag) => <span key={tag}>{tag}</span>)}
                  </span>
                </span>
              </button>
              <div className="skill-list-actions">
                <span className={`skill-risk is-${skill.riskLevel}`}>{riskLabels[skill.riskLevel]}</span>
                {isInstalled ? (
                  <>
                    <span className={enabled ? 'skill-check is-on' : 'skill-check'}>
                      <Icon name="check" />
                    </span>
                    <button
                      className={enabled ? 'settings-switch is-on' : 'settings-switch'}
                      type="button"
                      aria-label={enabled ? '停用技能' : '启用技能'}
                      aria-pressed={enabled}
                      disabled={isBusy}
                      onClick={() => void toggle(skill.slug, !enabled)}
                    >
                      <span />
                    </button>
                  </>
                ) : (
                  <Button size="small" loading={isBusy} onClick={() => void install(skill.slug)}>
                    安装
                  </Button>
                )}
              </div>
            </article>
          );
        }) : (
          <Empty description={loading ? '正在加载技能' : '没有找到匹配的技能'} />
        )}
      </div>

      <SkillDetailModal
        busySlug={busySlug}
        detail={detail}
        installed={detail ? installedBySlug.get(detail.slug) : undefined}
        onClose={() => setDetail(null)}
        onInstall={(slug) => void install(slug)}
        onToggle={(slug, enabled) => void toggle(slug, enabled)}
      />
    </section>
  );
}
