import { useEffect, useMemo, useState } from 'react';

import { Button, Text, toast } from '../ui';
import { Icon } from '../ui/icons';
import * as agentApi from '../../services/agentApi';
import type { Agent, AgentTemplate, XuanzhiAgentProfile } from '../../types/protocol';
import { ModelSelector, type EditableModelConfig } from './ModelSelector';

type AgentCreatePageProps = {
  currentUserId: string;
  isAdmin: boolean;
  existingAgent?: Agent;
  onCreated: (agentId: string) => void;
  onCancel: () => void;
};

const STEPS = ['选择 Agent', '模型配置', '身份信息', '偏好设置', '命名确认', '初始化'] as const;

const ROLE_OPTIONS = [
  '密码学研究员',
  '密评工程师',
  '安全架构师',
  '研究生/博士生',
  '高校教师',
  '产品经理',
  '软件工程师',
  '其他',
] as const;

const DOMAIN_OPTIONS = [
  '对称密码分析',
  '公钥密码分析',
  '后量子密码',
  '侧信道分析',
  '密评合规',
  '密码协议',
  'SM 系列算法',
  '轻量级密码',
  'AI + 密码',
  '芯片安全',
] as const;

const TONE_OPTIONS = ['严谨学术', '工程务实', '简洁高效'] as const;
const DEPTH_OPTIONS = ['快速概览', '标准分析', '深度研究'] as const;

const EXPERIENCE_LEVELS = [
  { value: 'beginner' as const, label: '初级' },
  { value: 'intermediate' as const, label: '中级' },
  { value: 'expert' as const, label: '专家' },
] as const;

function createDefaultProfile(isAdmin: boolean, existingAgent?: Agent): XuanzhiAgentProfile {
  const displayName = existingAgent?.profile?.identity.displayName ?? '';
  return existingAgent?.profile ?? {
    version: 1,
    agentName: existingAgent?.name ?? (displayName ? `${displayName}的玄知助理` : '我的玄知助理'),
    identity: {
      displayName,
      role: '',
      organization: '',
      researchFields: [],
      experience: 'intermediate',
    },
    requirements: {
      tone: '简洁高效',
      depth: '标准分析',
      language: 'zh-CN',
      autoMode: true,
      expertDomains: [],
      notificationPrefs: { wechat: true, email: false },
    },
    access: {
      role: isAdmin ? 'admin' : 'user',
      isolatedWorkspace: true,
    },
  };
}

function toggleValue(values: string[] | undefined, value: string) {
  const current = values ?? [];
  return current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
}

function normalizeProfile(profile: XuanzhiAgentProfile, isAdmin: boolean): XuanzhiAgentProfile {
  return {
    ...profile,
    agentName: profile.agentName.trim(),
    identity: {
      ...profile.identity,
      displayName: profile.identity.displayName.trim(),
      role: profile.identity.role.trim(),
      organization: profile.identity.organization?.trim(),
    },
    access: {
      role: isAdmin ? 'admin' : 'user',
      isolatedWorkspace: true,
    },
  };
}

function templateDescription(template: AgentTemplate) {
  if (template.id === 'openclaw-standard') {
    return '完整 OpenClaw 能力，独立文件、会话、记忆和技能目录。';
  }
  return `${template.runtimeType} runtime，统一 Sidecar 协议接入。`;
}

export function AgentCreatePage({
  currentUserId,
  isAdmin,
  existingAgent,
  onCreated,
  onCancel,
}: AgentCreatePageProps) {
  const [step, setStep] = useState(0);
  const [profile, setProfile] = useState<XuanzhiAgentProfile>(() => createDefaultProfile(isAdmin, existingAgent));
  const [templates, setTemplates] = useState<AgentTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState(existingAgent?.templateId ?? 'openclaw-standard');
  const [modelDraft, setModelDraft] = useState<EditableModelConfig>(() => ({
    provider: existingAgent?.modelConfig?.provider ?? 'openai-compatible',
    baseUrl: existingAgent?.modelConfig?.baseUrl ?? '',
    model: existingAgent?.modelConfig?.model ?? '',
    apiKey: '',
    modelVerified: Boolean(existingAgent?.modelConfig?.model),
  }));
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [initializing, setInitializing] = useState(false);
  const [initPhase, setInitPhase] = useState<'idle' | 'saving' | 'container' | 'model' | 'health' | 'ready' | 'failed'>('idle');
  const [initError, setInitError] = useState<string>();

  const workspaceName = existingAgent?.volumeName || existingAgent?.workspace || '初始化时分配独立 volume';
  const isInitialSetup = !existingAgent?.profile;
  const selectedTemplate = templates.find((template) => template.id === selectedTemplateId);

  useEffect(() => {
    let cancelled = false;
    setTemplatesLoading(true);
    agentApi
      .listAgentTemplates()
      .then((items) => {
        if (cancelled) return;
        setTemplates(items);
        if (!items.some((template) => template.id === selectedTemplateId) && items[0]) {
          setSelectedTemplateId(items[0].id);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(error instanceof Error ? error.message : '加载 Agent 模板失败');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTemplatesLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTemplateId]);

  const updateIdentity = (patch: Partial<XuanzhiAgentProfile['identity']>) => {
    setProfile((current) => ({ ...current, identity: { ...current.identity, ...patch } }));
  };

  const updateRequirements = (patch: Partial<XuanzhiAgentProfile['requirements']>) => {
    setProfile((current) => ({ ...current, requirements: { ...current.requirements, ...patch } }));
  };

  const canNext = useMemo(() => {
    if (step === 0) return Boolean(selectedTemplateId);
    if (step === 1) return Boolean(modelDraft.provider.trim() && modelDraft.baseUrl.trim() && modelDraft.model.trim() && modelDraft.modelVerified);
    if (step === 2) {
      return profile.identity.displayName.trim().length > 0 && profile.identity.role.trim().length > 0;
    }
    if (step === 4) {
      return profile.agentName.trim().length > 0;
    }
    return true;
  }, [modelDraft, profile, selectedTemplateId, step]);

  const findTargetAgent = async () => {
    if (existingAgent) return existingAgent;
    const agents = await agentApi.listAgents();
    const target = agents.find((agent) => agent.userId === currentUserId);
    if (target) return target;
    if (isAdmin) {
      return agentApi.createAgent({
        name: profile.agentName.trim() || '新的玄知助理',
        profile: normalizeProfile(profile, isAdmin),
      });
    }
    return undefined;
  };

  const initializeAgent = async () => {
    setInitializing(true);
    setInitError(undefined);
    setStep(5);
    try {
      setInitPhase('saving');
      const targetAgent = await findTargetAgent();
      if (!targetAgent) {
        throw new Error('没有找到当前用户的 Agent，请重新登录后再试');
      }

      setInitPhase('container');
      const result = await agentApi.initializeAgent(targetAgent.id, {
        templateId: selectedTemplateId,
        profile: normalizeProfile(profile, isAdmin),
      });

      setInitPhase('model');
      await agentApi.updateAgentModelConfig(result.agent.id, {
        provider: modelDraft.provider,
        baseUrl: modelDraft.baseUrl,
        model: modelDraft.model,
        apiKey: modelDraft.apiKey.trim() || undefined,
      });

      setInitPhase(result.provisioning.status === 'shared-sidecar' ? 'ready' : 'health');
      await new Promise((resolve) => setTimeout(resolve, 400));
      setInitPhase('ready');
      await new Promise((resolve) => setTimeout(resolve, 300));
      onCreated(result.agent.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : '初始化 Agent 失败';
      setInitPhase('failed');
      setInitError(message);
      toast.error(message);
    } finally {
      setInitializing(false);
    }
  };

  return (
    <section className="agent-wizard-page">
      <div className="agent-wizard-inner">
        <header className="agent-wizard-header">
          <h1>{isInitialSetup ? '初始化你的专属 Agent' : '编辑 Agent 信息'}</h1>
          <Text type="secondary">
            先选择 Agent 模板和模型，再写入身份与偏好。平台会为它准备独立运行空间，确认可用后进入聊天。
          </Text>
        </header>

        <div className="agent-wizard-steps">
          {STEPS.map((label, index) => (
            <div
              key={label}
              className={`agent-wizard-step-dot ${index === step ? 'active' : ''} ${index < step ? 'done' : ''}`}
            >
              <span className="agent-wizard-step-num">{index + 1}</span>
              <span className="agent-wizard-step-label">{label}</span>
            </div>
          ))}
        </div>

        <div className="agent-wizard-body">
          {step === 0 ? (
            <div className="agent-wizard-form">
              <div className="wizard-section">
                <Text strong>选择要创建的 Agent</Text>
                <Text type="secondary">每个用户 Agent 会运行在自己的容器或独立运行空间中。</Text>
              </div>
              <div className="agent-template-grid" aria-busy={templatesLoading}>
                {templatesLoading ? (
                  <div className="agent-template-loading">
                    <Icon name="loader" />
                    正在读取可用 Agent 模板
                  </div>
                ) : templates.map((template) => {
                  const selected = selectedTemplateId === template.id;
                  return (
                    <button
                      key={template.id}
                      type="button"
                      className={`agent-template-card ${selected ? 'active' : ''}`}
                      onClick={() => setSelectedTemplateId(template.id)}
                    >
                      <span className="agent-template-icon">
                        <Icon name={template.id.includes('openclaw') ? 'robot' : 'tool'} />
                      </span>
                      <span className="agent-template-main">
                        <strong>{template.name}</strong>
                        <span>{templateDescription(template)}</span>
                      </span>
                      <span className="agent-template-meta">
                        {template.capabilities.slice(0, 4).join(' / ')}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="agent-wizard-form">
              <div className="wizard-section">
                <Text strong>选择模型</Text>
                <Text type="secondary">这里会检测平台配置的本地 vLLM；如果没有检测到，也可以选择云厂商或自定义 OpenAI-compatible 服务。</Text>
              </div>
              <ModelSelector value={modelDraft} currentConfig={existingAgent?.modelConfig ?? undefined} onChange={setModelDraft} compact />
            </div>
          ) : null}

          {step === 2 ? (
            <div className="agent-wizard-form">
              <div className="wizard-field-row">
                <label className="wizard-field">
                  <span className="wizard-label">你的名字 *</span>
                  <input
                    className="wizard-input"
                    value={profile.identity.displayName}
                    onChange={(event) => updateIdentity({ displayName: event.target.value })}
                    placeholder="例如：张三"
                    autoFocus
                  />
                </label>
                <label className="wizard-field">
                  <span className="wizard-label">角色/职位 *</span>
                  <select
                    className="wizard-input wizard-select"
                    value={profile.identity.role}
                    onChange={(event) => updateIdentity({ role: event.target.value })}
                  >
                    <option value="">选择角色...</option>
                    {ROLE_OPTIONS.map((role) => (
                      <option key={role} value={role}>{role}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="wizard-field-row">
                <label className="wizard-field">
                  <span className="wizard-label">所属单位</span>
                  <input
                    className="wizard-input"
                    value={profile.identity.organization ?? ''}
                    onChange={(event) => updateIdentity({ organization: event.target.value })}
                    placeholder="例如：玄知实验室"
                  />
                </label>
                <div className="wizard-field">
                  <span className="wizard-label">经验水平</span>
                  <div className="wizard-choice-row">
                    {EXPERIENCE_LEVELS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        className={`wizard-choice-btn ${profile.identity.experience === option.value ? 'active' : ''}`}
                        onClick={() => updateIdentity({ experience: option.value })}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="wizard-section">
                <Text strong>研究方向</Text>
                <div className="wizard-chip-grid">
                  {DOMAIN_OPTIONS.map((domain) => {
                    const selected = (profile.identity.researchFields ?? []).includes(domain);
                    return (
                      <button
                        key={domain}
                        type="button"
                        className={`wizard-chip ${selected ? 'active' : ''}`}
                        onClick={() => updateIdentity({ researchFields: toggleValue(profile.identity.researchFields, domain) })}
                      >
                        {domain}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="agent-wizard-form">
              <div className="wizard-section">
                <Text strong>回复风格</Text>
                <div className="wizard-choice-row wizard-choice-padded">
                  {TONE_OPTIONS.map((tone) => (
                    <button
                      key={tone}
                      type="button"
                      className={`wizard-choice-btn ${profile.requirements.tone === tone ? 'active' : ''}`}
                      onClick={() => updateRequirements({ tone })}
                    >
                      {tone}
                    </button>
                  ))}
                </div>
              </div>

              <div className="wizard-section">
                <Text strong>分析深度</Text>
                <div className="wizard-choice-row wizard-choice-padded">
                  {DEPTH_OPTIONS.map((depth) => (
                    <button
                      key={depth}
                      type="button"
                      className={`wizard-choice-btn ${profile.requirements.depth === depth ? 'active' : ''}`}
                      onClick={() => updateRequirements({ depth })}
                    >
                      {depth}
                    </button>
                  ))}
                </div>
              </div>

              <div className="wizard-section">
                <Text strong>重点领域</Text>
                <div className="wizard-chip-grid wizard-choice-padded">
                  {DOMAIN_OPTIONS.map((domain) => {
                    const selected = (profile.requirements.expertDomains ?? []).includes(domain);
                    return (
                      <button
                        key={domain}
                        type="button"
                        className={`wizard-chip ${selected ? 'active' : ''}`}
                        onClick={() => updateRequirements({ expertDomains: toggleValue(profile.requirements.expertDomains, domain) })}
                      >
                        {domain}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="agent-wizard-form">
              <label className="wizard-field">
                <span className="wizard-label">助手名称 *</span>
                <input
                  className="wizard-input"
                  value={profile.agentName}
                  onChange={(event) => setProfile((current) => ({ ...current, agentName: event.target.value }))}
                  placeholder="例如：张三的密码分析助理"
                  autoFocus
                />
              </label>
              <div className="wizard-summary">
                <div className="wizard-summary-group">
                  <Text strong>即将初始化</Text>
                  <div className="wizard-summary-grid">
                    <div className="wizard-summary-item">
                      <span className="wizard-summary-label">模型</span>
                      <span>{modelDraft.model || '-'}</span>
                    </div>
                    <div className="wizard-summary-item">
                      <span className="wizard-summary-label">模板</span>
                      <span>{selectedTemplate?.name || selectedTemplateId}</span>
                    </div>
                    <div className="wizard-summary-item">
                      <span className="wizard-summary-label">运行空间</span>
                      <span className="mono">{workspaceName}</span>
                    </div>
                    <div className="wizard-summary-item">
                      <span className="wizard-summary-label">身份</span>
                      <span>{profile.identity.displayName || '-'}</span>
                    </div>
                    <div className="wizard-summary-item">
                      <span className="wizard-summary-label">角色</span>
                      <span>{profile.identity.role || '-'}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {step === 5 ? (
            <div className="agent-wizard-form">
              <div className={`agent-init-panel is-${initPhase}`} aria-live="polite">
                <span className="agent-init-icon">
                  {initPhase === 'ready' ? <Icon name="check-circle" /> : initPhase === 'failed' ? <Icon name="x-circle" /> : <Icon name="loader" />}
                </span>
                <div>
                  <h2>
                    {initPhase === 'ready'
                      ? 'Agent 已准备好'
                      : initPhase === 'failed'
                        ? '初始化失败'
                        : '正在创建你的 Agent'}
                  </h2>
                  <p>
                    {initPhase === 'saving'
                      ? '正在写入身份、偏好和模板选择。'
                      : initPhase === 'container'
                        ? '正在创建独立容器和持久化工作区。'
                        : initPhase === 'model'
                          ? '正在把选择的模型配置写入当前 Agent 容器。'
                        : initPhase === 'health'
                          ? '容器已启动，正在等待 OpenClaw 能力就绪。'
                          : initPhase === 'ready'
                            ? '运行时已经返回可用状态，即将进入聊天界面。'
                            : initPhase === 'failed'
                              ? initError
                              : '准备开始初始化。'}
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <footer className="agent-wizard-footer">
          <div>
            {step > 0 && step < 5 ? (
              <Button onClick={() => setStep((current) => current - 1)}>
                上一步
              </Button>
            ) : null}
          </div>
          <div className="wizard-footer-right">
            {step === 0 && !isInitialSetup ? <Button onClick={onCancel}>取消</Button> : null}
            {step < 4 ? (
              <Button type="primary" disabled={!canNext || templatesLoading} onClick={() => setStep((current) => current + 1)}>
                下一步
              </Button>
            ) : step === 4 ? (
              <Button type="primary" loading={initializing} disabled={!profile.agentName.trim()} onClick={initializeAgent}>
                创建 Agent 并进入聊天
              </Button>
            ) : initPhase === 'failed' ? (
              <Button type="primary" loading={initializing} onClick={initializeAgent}>
                重新初始化
              </Button>
            ) : null}
          </div>
        </footer>
      </div>
    </section>
  );
}
