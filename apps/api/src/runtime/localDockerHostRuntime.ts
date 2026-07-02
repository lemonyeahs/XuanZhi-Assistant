import { spawn } from 'node:child_process';

import type { AgentContainerRef, AgentContainerSpec, ContainerStatus, HostRuntime } from './hostRuntime.js';
import { safeAgentContainerName, safeAgentVolumeName } from './hostRuntime.js';

type DockerResult = {
  stdout: string;
  stderr: string;
};

function docker(args: string[]) {
  return new Promise<DockerResult>((resolve, reject) => {
    const child = spawn('docker', args, {
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(new Error(stderr.trim() || `docker ${args.join(' ')} exited with ${code}`));
    });
  });
}

function isAlreadyExists(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /already exists|is already in use/i.test(message);
}

export class LocalDockerHostRuntime implements HostRuntime {
  readonly hostId = 'local';

  async ensureNetwork(networkName: string) {
    await docker(['network', 'inspect', networkName]).catch(async () => {
      await docker(['network', 'create', networkName]);
    });
  }

  async createAgentContainer(input: AgentContainerSpec): Promise<AgentContainerRef> {
    const containerName = safeAgentContainerName(input.agent.id);
    const volumeName = safeAgentVolumeName(input.agent.id);
    const sidecarInternalUrl = `http://${containerName}:${input.template.sidecarPort}`;

    await this.ensureNetwork(input.networkName);
    await docker(['volume', 'create', volumeName]);

    const exists = await this.inspectAgentContainer(containerName);
    if (!exists.exists) {
      const args = [
        'create',
        '--name', containerName,
        '--network', input.networkName,
        '--restart', 'unless-stopped',
        '--memory', '4g',
        '--cpus', '2',
        '--pids-limit', '512',
        '-v', `${volumeName}:/workspace`,
        '-e', `XUANZHI_AGENT_ID=${input.agent.id}`,
        '-e', `XUANZHI_TEMPLATE_ID=${input.template.id}`,
        '-e', `MODEL_PROVIDER=openai-compatible`,
        '-e', `MODEL_BASE_URL=${input.modelBaseUrl ?? ''}`,
        '-e', `MODEL_NAME=${input.modelName ?? ''}`,
        input.template.image,
      ];
      await docker(args).catch((error) => {
        if (!isAlreadyExists(error)) throw error;
      });
    }

    const inspected = await this.inspectAgentContainer(containerName);
    return {
      hostId: this.hostId,
      containerId: inspected.containerId,
      containerName,
      volumeName,
      sidecarInternalUrl,
    };
  }

  async startAgentContainer(containerName: string) {
    assertManagedContainer(containerName);
    await docker(['start', containerName]);
  }

  async stopAgentContainer(containerName: string) {
    assertManagedContainer(containerName);
    await docker(['stop', containerName]);
  }

  async inspectAgentContainer(containerName: string): Promise<ContainerStatus> {
    assertManagedContainer(containerName);
    const result = await docker([
      'inspect',
      '--format',
      '{{.Id}}|{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}',
      containerName,
    ]).catch(() => undefined);

    if (!result) {
      return {
        exists: false,
        running: false,
        containerName,
      };
    }

    const [containerId, running, health] = result.stdout.trim().split('|');
    return {
      exists: true,
      running: running === 'true',
      containerId,
      containerName,
      health: health || undefined,
    };
  }
}

function assertManagedContainer(containerName: string) {
  if (!containerName.startsWith('xuanzhi-agent-')) {
    throw new Error(`Refusing to operate unmanaged container: ${containerName}`);
  }
}
