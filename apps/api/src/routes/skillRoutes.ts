import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Agent } from '@xuanzhi/shared/protocol';

import type { AppDependencies } from '../app/dependencies.js';
import { requireUserAuth } from '../http/taskGuards.js';
import { SidecarClient } from '../runtime/sidecarClient.js';
import { getSkillCatalogItem, listSkillCatalog, type SkillCatalogItem } from '../skills/skillCatalog.js';

function parseSkillMarkdown(skillMarkdown: string) {
  const lines = skillMarkdown.replace(/\r\n/g, '\n').split('\n');
  const sections: Array<{ title: string; content: string }> = [];
  let current: { title: string; lines: string[] } | null = null;
  const intro: string[] = [];

  for (const line of lines) {
    const heading = line.match(/^##\s+(.+)$/);
    if (heading) {
      if (current) {
        sections.push({ title: current.title, content: current.lines.join('\n').trim() });
      }
      current = { title: heading[1].trim(), lines: [] };
      continue;
    }

    if (line.startsWith('# ')) {
      continue;
    }

    if (current) {
      current.lines.push(line);
    } else {
      intro.push(line);
    }
  }

  if (current) {
    sections.push({ title: current.title, content: current.lines.join('\n').trim() });
  }

  return {
    overview: intro.join('\n').trim(),
    sections: sections.filter((section) => section.content),
  };
}

function publicSkill(skill: SkillCatalogItem, options: { includeDetails?: boolean } = {}) {
  const { skillMarkdown: _skillMarkdown, ...metadata } = skill;
  if (!options.includeDetails) {
    return metadata;
  }
  const markdown = parseSkillMarkdown(skill.skillMarkdown);
  return {
    ...metadata,
    markdownOverview: markdown.overview,
    markdownSections: markdown.sections,
  };
}

function assertAgentAccess(agent: Agent | undefined, userId: string, isAdmin: boolean) {
  return Boolean(agent && (isAdmin || agent.userId === userId));
}

function sidecarClientForAgent(agent: Agent, dependencies: AppDependencies) {
  return SidecarClient.fromAgent(
    agent,
    dependencies.config.runtime.sidecarUrl,
    dependencies.config.runtime.sidecarRequestTimeoutMs,
  );
}

async function ensureAgentSidecar(agent: Agent, dependencies: AppDependencies) {
  const runtimeContainers = dependencies.config.features.runtimeContainers;
  let current = agent;

  if (runtimeContainers && !current.containerName) {
    current = await dependencies.services.hostRuntime.prepareAgentContainer(current.id);
  }

  if (runtimeContainers && current.containerName) {
    const status = await dependencies.services.hostRuntime.inspectAgentContainer(current.id);
    if (!status.exists) {
      current = await dependencies.services.hostRuntime.prepareAgentContainer(current.id, current.templateId);
    }
  }

  if (runtimeContainers && current.containerName) {
    const status = await dependencies.services.hostRuntime.inspectAgentContainer(current.id);
    if (!status.running) {
      current = await dependencies.services.hostRuntime.startAgentContainer(current.id);
    }
  }

  const client = sidecarClientForAgent(current, dependencies);
  if (!client) {
    throw new Error('Agent sidecar is not configured');
  }
  return client;
}

function handleSkillError(reply: FastifyReply, action: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const status = /not configured|not prepared/i.test(message) ? 409 : 502;
  return reply.status(status).send({ message: `${action}失败: ${message}` });
}

export function registerSkillRoutes(app: FastifyInstance, dependencies: AppDependencies) {
  app.get('/api/skills/catalog', async (request) => {
    const query = (request.query as { q?: string }).q;
    const results = listSkillCatalog(query).map((skill) => publicSkill(skill));
    const bins = [...new Set(results.map((skill) => skill.category))];
    return { results, bins };
  });

  app.get('/api/skills/catalog/:slug', async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const skill = getSkillCatalogItem(slug);
    if (!skill) {
      return reply.status(404).send({ message: '技能不存在' });
    }
    return publicSkill(skill, { includeDetails: true });
  });

  app.get('/api/agents/:agentId/skills', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId } = request.params as { agentId: string };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      return await client.listSkills();
    } catch (error) {
      return handleSkillError(reply, '获取 Agent 技能', error);
    }
  });

  app.post('/api/agents/:agentId/skills/install', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId } = request.params as { agentId: string };
    const body = request.body as { slug?: string };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }
    if (!body.slug) {
      return reply.status(400).send({ message: '请提供技能 slug' });
    }

    const skill = getSkillCatalogItem(body.slug);
    if (!skill) {
      return reply.status(404).send({ message: '技能不存在' });
    }
    if (!skill.allowedRoles.includes(auth.user.role)) {
      return reply.status(403).send({ message: '当前账号无权安装此技能' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      const result = await client.installSkill({
        slug: skill.slug,
        name: skill.name,
        version: skill.version,
        category: skill.category,
        summary: skill.summary,
        skillMarkdown: skill.skillMarkdown,
      });
      return reply.status(201).send(result);
    } catch (error) {
      return handleSkillError(reply, '安装技能', error);
    }
  });

  app.patch('/api/agents/:agentId/skills/:skillKey', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId, skillKey } = request.params as { agentId: string; skillKey: string };
    const body = request.body as { enabled?: boolean };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent 不存在' });
    }
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      return reply.status(400).send({ message: 'enabled 必须是布尔值' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      return await client.updateSkill(skillKey, { enabled: body.enabled });
    } catch (error) {
      return handleSkillError(reply, '更新技能', error);
    }
  });

  app.delete('/api/agents/:agentId/skills/:skillKey', async (request, reply) => {
    const auth = requireUserAuth(request, reply, dependencies);
    if (!auth) return;

    const { agentId, skillKey } = request.params as { agentId: string; skillKey: string };
    const agent = dependencies.store.getAgent(agentId);
    if (!assertAgentAccess(agent, auth.user.id, auth.user.role === 'admin')) {
      return reply.status(404).send({ message: 'Agent not found' });
    }

    try {
      const client = await ensureAgentSidecar(agent!, dependencies);
      return await client.uninstallSkill(skillKey);
    } catch (error) {
      return handleSkillError(reply, 'Uninstall skill', error);
    }
  });
}
