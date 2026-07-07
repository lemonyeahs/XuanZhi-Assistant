import type { AgentTemplate } from './hostRuntime.js';

export const builtinAgentTemplates: AgentTemplate[] = [
  {
    id: 'openclaw-standard',
    name: 'OpenClaw Standard',
    runtimeType: 'openclaw',
    image: 'xuanzhi/agent-openclaw:2026.6.10-baseline',
    imagePullPolicy: 'if-not-present',
    sidecarPort: 8787,
    capabilities: [
      'chat',
      'sessions',
      'files',
      'skills',
      'capability-center',
      'bundles',
      'extensions',
      'extensions.invoke',
    ],
  },
];

export function getAgentTemplate(templateId: string) {
  return builtinAgentTemplates.find((template) => template.id === templateId);
}
