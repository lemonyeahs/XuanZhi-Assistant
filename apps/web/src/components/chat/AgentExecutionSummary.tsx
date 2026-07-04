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
  return '系统';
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

function previewText(value: string) {
  return value.replace(/\s+/g, ' ').trim().slice(0, 520);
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
          {steps.map((step) => (
            <div className="agent-step-row" key={step.id}>
              <StatusIcon status={step.status} />
              <div className="agent-step-main">
                <span className="agent-step-meta">
                  <span className={`agent-step-kind is-${step.type ?? 'system'}`}>{stepTypeLabel(step.type)}</span>
                  <span className={`agent-step-state is-${step.status}`}>{stepStatusLabel(step.status)}</span>
                </span>
                <span className="agent-step-text">{formatAgentStep(step)}</span>
              </div>
              {step.durationMs ? <span className="agent-step-duration">{step.durationMs}ms</span> : null}
              {step.result ? (
                <details className="agent-step-result">
                  <summary>查看结果</summary>
                  <pre>{previewText(step.result)}</pre>
                </details>
              ) : null}
              {mode === 'debug' ? (
                <details className="agent-step-debug">
                  <summary>调试信息</summary>
                  <pre>{JSON.stringify(step, null, 2)}</pre>
                </details>
              ) : null}
            </div>
          ))}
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
