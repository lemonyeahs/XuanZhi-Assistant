import type { AgentTemplate } from './hostRuntime.js';

export const builtinAgentTemplates: AgentTemplate[] = [
  {
    id: 'openclaw-standard',
    name: 'OpenClaw 标准版',
    runtimeType: 'openclaw',
    image: 'xuanzhi/agent-openclaw:2026.6.10-baseline',
    sidecarPort: 8787,
    capabilities: ['chat', 'sessions', 'files', 'skills'],
  },
];

export function getAgentTemplate(templateId: string) {
  return builtinAgentTemplates.find((template) => template.id === templateId);
}
