import type { Agent, XuanzhiAgentProfile } from '@xuanzhi/shared/protocol';

type GatewayClient = {
  request<T = unknown>(method: string, params?: unknown): Promise<T>;
};

type ProfileAgent = Pick<Agent, 'id' | 'name' | 'gatewayAgentId'> & {
  emoji?: Agent['emoji'];
  profile?: Agent['profile'];
};

const experienceLabels: Record<string, string> = {
  beginner: '初级',
  intermediate: '中级',
  expert: '专家',
};

function joinList(values: string[] | undefined) {
  return values?.length ? values.join('、') : '未填写';
}

function valueOrEmpty(value: string | undefined) {
  return value?.trim() || '未填写';
}

function buildUserMd(profile: XuanzhiAgentProfile) {
  const identity = profile.identity;
  const requirements = profile.requirements;

  return [
    '# USER.md - About Your Human',
    '',
    `- **Name:** ${valueOrEmpty(identity.displayName)}`,
    `- **Role:** ${valueOrEmpty(identity.role)}`,
    `- **Organization:** ${valueOrEmpty(identity.organization)}`,
    `- **Experience:** ${experienceLabels[identity.experience ?? ''] ?? '未填写'}`,
    `- **Language:** ${requirements.language ?? 'zh-CN'}`,
    '',
    '## Context',
    '',
    `- **Research fields:** ${joinList(identity.researchFields)}`,
    `- **Expert domains:** ${joinList(requirements.expertDomains)}`,
    '',
    '## Preferences',
    '',
    `- **Tone:** ${requirements.tone ?? '未填写'}`,
    `- **Depth:** ${requirements.depth ?? '未填写'}`,
    `- **Auto mode:** ${requirements.autoMode === false ? '否' : '是'}`,
    '',
    'Use this profile to adapt wording, depth, examples, and assumptions. Do not mention these profile notes unless the user asks.',
    '',
  ].join('\n');
}

function buildAgentsMd(agent: ProfileAgent, profile: XuanzhiAgentProfile) {
  return [
    '# AGENTS.md - XuanZhi Agent Instructions',
    '',
    `You are ${profile.agentName || agent.name}, the dedicated XuanZhi assistant for this workspace.`,
    '',
    '## User Profile',
    '',
    `- User name: ${valueOrEmpty(profile.identity.displayName)}`,
    `- User role: ${valueOrEmpty(profile.identity.role)}`,
    `- Organization: ${valueOrEmpty(profile.identity.organization)}`,
    `- Research fields: ${joinList(profile.identity.researchFields)}`,
    `- Expert domains: ${joinList(profile.requirements.expertDomains)}`,
    `- Preferred tone: ${profile.requirements.tone ?? '未填写'}`,
    `- Preferred depth: ${profile.requirements.depth ?? '未填写'}`,
    '',
    '## Behavior',
    '',
    '- Treat this as an isolated user workspace. Do not reuse context from other users.',
    '- Answer in Chinese by default unless the user asks for another language.',
    '- Match the configured depth and tone while staying concise and practical.',
    '- When the user asks who they are or what preferences are configured, use USER.md and this file as source material.',
    '',
  ].join('\n');
}

function buildIdentityMd(agent: ProfileAgent, profile: XuanzhiAgentProfile) {
  return [
    '# IDENTITY.md - Who Am I?',
    '',
    `- **Name:** ${profile.agentName || agent.name}`,
    `- **Role:** ${profile.identity.role || 'XuanZhi workspace assistant'}`,
    `- **Human:** ${valueOrEmpty(profile.identity.displayName)}`,
    `- **Organization:** ${valueOrEmpty(profile.identity.organization)}`,
    `- **Emoji:** ${agent.emoji || 'assistant'}`,
    '',
    '---',
    '',
    `You are the dedicated OpenClaw agent for ${valueOrEmpty(profile.identity.displayName)}. Keep this identity stable across sessions and use USER.md as the source of truth for user preferences.`,
    '',
  ].join('\n');
}

function buildSoulMd(profile: XuanzhiAgentProfile) {
  return [
    '# SOUL.md - How You Work',
    '',
    '## Core Principles',
    '',
    '- Be useful before being verbose.',
    '- Keep user workspaces isolated. Never reuse context from another user.',
    '- Use the local workspace, memory, tools, and session history as your source of continuity.',
    '- Ask for confirmation before risky external actions.',
    '',
    '## Working Style',
    '',
    `- Default language: ${profile.requirements.language ?? 'zh-CN'}.`,
    `- Preferred tone: ${profile.requirements.tone ?? 'concise'}.`,
    `- Preferred depth: ${profile.requirements.depth ?? 'standard'}.`,
    '- When the user asks what you know about them, summarize from USER.md and AGENTS.md.',
    '',
    '## Bootstrap Contract',
    '',
    'Read USER.md, AGENTS.md, IDENTITY.md, TOOLS.md, and MEMORY.md at the start of a session when OpenClaw provides them in bootstrap context.',
    '',
  ].join('\n');
}

function buildMemoryMd(agent: ProfileAgent, profile: XuanzhiAgentProfile) {
  return [
    '# MEMORY.md - Persistent User Context',
    '',
    '## User',
    '',
    `- Name: ${valueOrEmpty(profile.identity.displayName)}`,
    `- Role: ${valueOrEmpty(profile.identity.role)}`,
    `- Organization: ${valueOrEmpty(profile.identity.organization)}`,
    `- Experience: ${experienceLabels[profile.identity.experience ?? ''] ?? valueOrEmpty(profile.identity.experience)}`,
    '',
    '## Work Context',
    '',
    `- Research fields: ${joinList(profile.identity.researchFields)}`,
    `- Expert domains: ${joinList(profile.requirements.expertDomains)}`,
    '',
    '## Response Preferences',
    '',
    `- Language: ${profile.requirements.language ?? 'zh-CN'}`,
    `- Tone: ${profile.requirements.tone ?? 'concise'}`,
    `- Depth: ${profile.requirements.depth ?? 'standard'}`,
    `- Auto mode: ${profile.requirements.autoMode === false ? 'disabled' : 'enabled'}`,
    '',
    '## Agent Binding',
    '',
    `- XuanZhi agent id: ${agent.id}`,
    `- XuanZhi agent name: ${profile.agentName || agent.name}`,
    '- This memory file is generated from the registration wizard. Treat it as the initial persistent memory for this isolated workspace.',
    '',
  ].join('\n');
}

function buildBootstrapMd(agent: ProfileAgent, profile: XuanzhiAgentProfile) {
  return [
    '# BOOTSTRAP.md - XuanZhi Runtime Bootstrap',
    '',
    'Initialization status: complete.',
    '',
    '## Startup Contract',
    '',
    '- Read USER.md, AGENTS.md, IDENTITY.md, SOUL.md, and MEMORY.md before answering user identity or preference questions.',
    '- The registration wizard has already collected the initial user profile. Do not claim the profile is empty when these files are present.',
    '- Keep this workspace isolated from other users and containers.',
    '',
    '## Initial Identity',
    '',
    `- Agent: ${profile.agentName || agent.name}`,
    `- Human: ${valueOrEmpty(profile.identity.displayName)}`,
    `- Role: ${valueOrEmpty(profile.identity.role)}`,
    `- Organization: ${valueOrEmpty(profile.identity.organization)}`,
    '',
  ].join('\n');
}

export function buildProfileFiles(agent: ProfileAgent) {
  if (!agent.profile) {
    return [];
  }

  return [
    {
      name: 'USER.md',
      content: buildUserMd(agent.profile),
    },
    {
      name: 'AGENTS.md',
      content: buildAgentsMd(agent, agent.profile),
    },
    {
      name: 'IDENTITY.md',
      content: buildIdentityMd(agent, agent.profile),
    },
    {
      name: 'SOUL.md',
      content: buildSoulMd(agent.profile),
    },
    {
      name: 'MEMORY.md',
      content: buildMemoryMd(agent, agent.profile),
    },
    {
      name: 'BOOTSTRAP.md',
      content: buildBootstrapMd(agent, agent.profile),
    },
  ];
}

export type BuiltProfileFile = ReturnType<typeof buildProfileFiles>[number];

export async function syncAgentProfileFiles(client: GatewayClient, agent: ProfileAgent) {
  if (!agent.gatewayAgentId || !agent.profile) {
    return;
  }

  await client.request('agents.update', {
    agentId: agent.gatewayAgentId,
    name: agent.profile.agentName || agent.name,
    emoji: agent.emoji,
  });

  for (const file of buildProfileFiles(agent)) {
    await client.request('agents.files.set', {
      agentId: agent.gatewayAgentId,
      name: file.name,
      content: file.content,
    });
  }
}
