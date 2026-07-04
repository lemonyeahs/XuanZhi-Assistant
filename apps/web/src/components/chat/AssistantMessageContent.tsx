import { useMemo } from 'react';

import type { Message } from '../../types/protocol';
import { normalizeAgentMessage, type NormalizedAgentMessage } from '../../utils/agentMessage';
import { AgentExecutionSummary } from './AgentExecutionSummary';
import { CodeCard } from './CodeCard';
import { GeneratedFileList } from './GeneratedFileList';
import { MarkdownContent } from './MarkdownContent';
import { RunResult } from './RunResult';

type AssistantMessageContentProps = {
  message: Message;
  normalized?: NormalizedAgentMessage;
  contextRecords?: Message[];
};

function contextTitle(content: string) {
  const firstMeaningfulLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstMeaningfulLine) return '上下文记录';
  return firstMeaningfulLine.replace(/^#+\s*/, '').slice(0, 48);
}

function contextPreview(content: string) {
  return content.replace(/\s+/g, ' ').trim().slice(0, 180);
}

function ContextRecordPanel({ records }: { records: Message[] }) {
  if (records.length === 0) return null;

  return (
    <details className="assistant-context-records">
      <summary>
        <span>上下文记录</span>
        <small>{records.length} 条工具读取结果已收起</small>
      </summary>
      <div className="assistant-context-record-list">
        {records.map((record, index) => (
          <article className="assistant-context-record" key={record.id}>
            <span className="assistant-context-index">{index + 1}</span>
            <div>
              <strong>{contextTitle(record.content)}</strong>
              <p>{contextPreview(record.content)}</p>
            </div>
          </article>
        ))}
      </div>
    </details>
  );
}

export function AssistantMessageContent({ message, normalized, contextRecords = [] }: AssistantMessageContentProps) {
  const parsed = useMemo(() => normalized ?? normalizeAgentMessage(message), [message, normalized]);
  const { steps, finalAnswer, codeBlocks, generatedFiles, runResult } = parsed;

  return (
    <div className="assistant-message-content">
      {steps.length > 0 ? <AgentExecutionSummary steps={steps} mode="standard" /> : null}
      <ContextRecordPanel records={contextRecords} />
      {finalAnswer ? <MarkdownContent content={finalAnswer} streaming={message.status === 'streaming'} /> : null}
      {codeBlocks.map((block) => (
        <CodeCard key={block.id} fileName={block.fileName} language={block.language} code={block.code} />
      ))}
      <GeneratedFileList files={generatedFiles} />
      {runResult ? <RunResult {...runResult} /> : null}
    </div>
  );
}
