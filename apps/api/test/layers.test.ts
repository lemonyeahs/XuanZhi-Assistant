import { describe, expect, it } from 'vitest';

import { createAppDependencies } from '../src/app/dependencies.js';
import { mergeLocalAndSessionTask } from '../src/services/taskService.js';

describe('backend layers', () => {
  it('creates tasks through the service layer and publishes the created event', () => {
    const dependencies = createAppDependencies();
    const task = dependencies.services.tasks.createTask({
      userId: 'user_a',
      title: 'Layered task',
      userInput: 'Create a layered backend',
      intent: 'coding',
    });

    expect(task).toMatchObject({
      userId: 'user_a',
      title: 'Layered task',
      intent: 'coding',
      status: 'created',
    });
    expect(dependencies.store.listEvents(task.id).map((event) => event.type)).toEqual(['task.created']);
  });

  it('moves approval completion workflow into the approval service', () => {
    const dependencies = createAppDependencies();
    const task = dependencies.services.tasks.createTask({
      userId: 'user_a',
      title: 'Approval task',
      userInput: 'Approve the work',
      intent: 'general',
    });
    const approval = dependencies.store.addApproval({
      userId: task.userId,
      taskId: task.id,
      title: 'Approve work',
      description: 'Allow the task to complete',
      action: 'task.complete',
      payload: {},
    });

    const updated = dependencies.services.approvals.updateApproval(approval.id, 'user_a', 'approved');

    expect(updated.status).toBe('approved');
    expect(dependencies.store.getOwnedTask(task.id, 'user_a')?.status).toBe('completed');
    expect(dependencies.store.listMessages(task.id).at(-1)).toMatchObject({
      role: 'assistant',
    });
    expect(dependencies.store.listEvents(task.id).map((event) => event.type)).toContain('task.completed');
  });

  it('lets completed session projections close a locally running task', async () => {
    const dependencies = createAppDependencies();
    const agent = dependencies.store.createAgent({
      userId: 'user_a',
      name: 'OpenClaw main',
      gatewayAgentId: 'main',
      workspace: 'workspace-main',
    });
    const task = dependencies.store.createTask({
      userId: 'user_a',
      agentId: agent.id,
      sessionKey: 'agent:main:task:task_running_projection',
      title: 'Running projection',
      userInput: 'Running projection',
      intent: 'general',
    });
    dependencies.store.updateTaskStatus(task.id, 'running');
    const sessionTask = {
      ...task,
      status: 'completed',
      updatedAt: new Date(Date.now() + 1_000).toISOString(),
    } as const;

    expect(mergeLocalAndSessionTask(dependencies.store.getOwnedTask(task.id, 'user_a'), sessionTask).status).toBe('completed');
  });
});
