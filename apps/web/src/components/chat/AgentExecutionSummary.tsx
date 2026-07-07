import { useMemo, useState } from 'react';

import { Button, Tag } from '../ui';
import { Icon } from '../ui/icons';
import type { AgentExecutionMode, AgentStep, AgentStepStatus } from '../../utils/agentMessage';
import { formatAgentStep } from '../../utils/agentMessage';

type AgentExecutionSummaryProps = {
  steps: AgentStep[];
  mode?: AgentExecutionMode;
};

function StatusIcon({ status }: { status: AgentStepStatus }) {
  const iconName =
    status === 'running'
      ? 'loader'
      : status === 'success'
        ? 'check-circle'
        : status === 'warning'
          ? 'alert-triangle'
          : status === 'error'
            ? 'x-circle'
            : 'circle';

  return <Icon name={iconName} className={`agent-step-status-icon is-${status}`} />;
}

function stepTypeLabel(type?: string) {
  if (type === 'read') return '读取';
  if (type === 'write') return '写入';
  if (type === 'exec') return '命令';
  if (type === 'search') return '搜索';
  if (type === 'edit') return '修改';
  if (type === 'install') return '安装';
  if (type === 'test') return '测试';
  if (type === 'think') return '分析';
  return '工具';
}

function stepStatusLabel(status: AgentStepStatus) {
  if (status === 'success') return '完成';
  if (status === 'running') return '进行中';
  if (status === 'warning') return '注意';
  if (status === 'error') return '失败';
  return '等待';
}

function statusTagColor(steps: AgentStep[]) {
  if (steps.some((step) => step.status === 'error')) return 'error';
  if (steps.some((step) => step.status === 'warning')) return 'warning';
  if (steps.some((step) => step.status === 'running')) return 'processing';
  return 'success';
}

function summaryText(steps: AgentStep[]) {
  const completedCount = steps.filter((step) => step.status === 'success').length;
  const runningIndex = steps.findIndex((step) => step.status === 'running');
  const hasError = steps.some((step) => step.status === 'error');

  if (hasError) return `执行受阻，已完成 ${completedCount} / ${steps.length} 步`;
  if (runningIndex >= 0) return `正在执行第 ${runningIndex + 1} / ${steps.length} 步`;
  return `已完成 ${completedCount} 个步骤`;
}

function formatStructuredValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return undefined;
  }
}

function compactPreview(value?: string) {
  if (!value) return undefined;
  const compact = value.replace(/\s+/g, ' ').trim();
  return compact.length > 128 ? `${compact.slice(0, 128)}...` : compact;
}

function stepIconName(type?: string) {
  if (type === 'read') return 'file-search';
  if (type === 'write' || type === 'edit') return 'file-text';
  if (type === 'search') return 'search';
  if (type === 'think') return 'bulb';
  if (type === 'install' || type === 'test') return 'experiment';
  return 'tool';
}

function StepDetailBlock({ label, value }: { label: string; value?: string }) {
  if (!value) return null;
  return (
    <details className="agent-step-detail">
      <summary>{label}</summary>
      <pre>{value}</pre>
    </details>
  );
}

export function AgentExecutionSummary({ steps, mode = 'standard' }: AgentExecutionSummaryProps) {
  const [open, setOpen] = useState(mode === 'debug');
  const counts = useMemo(() => ({
    success: steps.filter((step) => step.status === 'success').length,
    running: steps.filter((step) => step.status === 'running').length,
    error: steps.filter((step) => step.status === 'error').length,
  }), [steps]);

  if (mode === 'simple' || steps.length === 0) {
    return null;
  }

  return (
    <section className={`agent-execution-summary is-${mode}`} aria-label="执行轨迹">
      <button
        className="agent-execution-trigger"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="agent-execution-title">
          <Icon name={counts.running ? 'loader' : 'tool'} />
          执行轨迹
        </span>
        <Tag color={statusTagColor(steps)}>{summaryText(steps)}</Tag>
        <span className="agent-execution-metrics">
          {counts.success} 完成
          {counts.running ? ` · ${counts.running} 进行中` : ''}
          {counts.error ? ` · ${counts.error} 失败` : ''}
        </span>
        <Icon name="chevron-down" className={`agent-execution-chevron ${open ? 'is-open' : ''}`} />
      </button>

      {open ? (
        <div className="agent-execution-content">
          {steps.map((step, index) => {
            const argumentText = formatStructuredValue(step.arguments);
            const resultText = step.result || step.stdout;
            const errorText = step.isError ? step.result : step.stderr;
            const detailPreview = compactPreview(step.command || step.detail || step.rawName);
            return (
              <article className="agent-step-row" key={step.id}>
                <div className={`agent-step-rail is-${step.status}`}>
                  <Icon name={stepIconName(step.type)} />
                  <span>{index + 1}</span>
                </div>
                <div className="agent-step-main">
                  <div className="agent-step-heading">
                    <span className="agent-step-meta">
                      <span className={`agent-step-kind is-${step.type ?? 'system'}`}>{stepTypeLabel(step.type)}</span>
                      <span className={`agent-step-state is-${step.status}`}>{stepStatusLabel(step.status)}</span>
                    </span>
                    {step.durationMs ? <span className="agent-step-duration">{step.durationMs}ms</span> : null}
                  </div>
                  <div className="agent-step-title-line">
                    <StatusIcon status={step.status} />
                    <span className="agent-step-text">{formatAgentStep(step)}</span>
                  </div>
                  {detailPreview ? <p className="agent-step-preview">{detailPreview}</p> : null}
                  <div className="agent-step-detail-grid">
                    <StepDetailBlock label="输入" value={argumentText} />
                    <StepDetailBlock label={step.isError ? '错误' : '查看结果'} value={step.isError ? errorText : resultText} />
                    {mode === 'debug' ? <StepDetailBlock label="调试" value={JSON.stringify(step, null, 2)} /> : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      {mode === 'debug' ? (
        <Button type="text" size="small" onClick={() => setOpen((value) => !value)}>
          {open ? '收起调试信息' : '展开调试信息'}
        </Button>
      ) : null}
    </section>
  );
}
