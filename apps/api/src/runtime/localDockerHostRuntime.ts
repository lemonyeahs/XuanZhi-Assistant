import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import http from 'node:http';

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

function isNotFound(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /no such|not found|status 404/i.test(message);
}

function hasDockerSocket() {
  return process.platform !== 'win32' && existsSync('/var/run/docker.sock');
}

function dockerSocketRequest<T>(method: 'DELETE' | 'GET' | 'POST', path: string, body?: unknown) {
  return new Promise<T>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const request = http.request({
      method,
      path,
      socketPath: '/var/run/docker.sock',
      headers: payload
        ? {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload),
          }
        : undefined,
    }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        text += chunk;
      });
      response.on('end', () => {
        const status = response.statusCode ?? 0;
        if (status >= 200 && status < 300) {
          if (!text) {
            resolve({} as T);
            return;
          }
          try {
            resolve(JSON.parse(text) as T);
          } catch {
            resolve(text as T);
          }
          return;
        }
        let message = text || `Docker Engine API ${method} ${path} failed with status ${status}`;
        try {
          const payload = JSON.parse(text) as { message?: string };
          message = payload.message || message;
        } catch {
          // Keep plain-text daemon errors.
        }
        reject(new Error(`${message} (status ${status})`));
      });
    });
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
}

function imageRefForPath(image: string) {
  return image.replace(/:/g, ':').replace(/\//g, '/');
}

export class LocalDockerHostRuntime implements HostRuntime {
  readonly hostId = 'local';

  private async ensureImage(image: string, pullPolicy: 'if-not-present' | 'always' | 'never' = 'if-not-present') {
    if (pullPolicy === 'never') {
      return;
    }

    if (hasDockerSocket()) {
      const encodedImage = encodeURIComponent(imageRefForPath(image));
      const exists = await dockerSocketRequest('GET', `/images/${encodedImage}/json`).then(
        () => true,
        (error) => {
          if (!isNotFound(error)) throw error;
          return false;
        },
      );
      if (exists && pullPolicy !== 'always') {
        return;
      }
      await dockerSocketRequest('POST', `/images/create?fromImage=${encodeURIComponent(image)}`);
      return;
    }

    const exists = await docker(['image', 'inspect', image]).then(
      () => true,
      () => false,
    );
    if (exists && pullPolicy !== 'always') {
      return;
    }
    await docker(['pull', image]);
  }

  async ensureNetwork(networkName: string) {
    if (hasDockerSocket()) {
      await dockerSocketRequest('GET', `/networks/${encodeURIComponent(networkName)}`).catch(async (error) => {
        if (!isNotFound(error)) throw error;
        await dockerSocketRequest('POST', '/networks/create', {
          Name: networkName,
          Driver: 'bridge',
          CheckDuplicate: true,
        });
      });
      return;
    }
    await docker(['network', 'inspect', networkName]).catch(async () => {
      await docker(['network', 'create', networkName]);
    });
  }

  async createAgentContainer(input: AgentContainerSpec): Promise<AgentContainerRef> {
    const containerName = safeAgentContainerName(input.agent.id);
    const volumeName = safeAgentVolumeName(input.agent.id);
    const sidecarInternalUrl = `http://${containerName}:${input.template.sidecarPort}`;

    await this.ensureNetwork(input.networkName);
    await this.ensureImage(
      input.template.image,
      input.template.imagePullPolicy ?? 'if-not-present',
    );
    if (hasDockerSocket()) {
      await dockerSocketRequest('POST', '/volumes/create', { Name: volumeName });

      const exists = await this.inspectAgentContainer(containerName);
      if (!exists.exists) {
        await dockerSocketRequest('POST', `/containers/create?name=${encodeURIComponent(containerName)}`, {
          Image: input.template.image,
          Env: [
            `XUANZHI_AGENT_ID=${input.agent.id}`,
            `XUANZHI_TEMPLATE_ID=${input.template.id}`,
            'MODEL_PROVIDER=openai-compatible',
            `MODEL_BASE_URL=${input.modelBaseUrl ?? ''}`,
            `MODEL_NAME=${input.modelName ?? ''}`,
          ],
          HostConfig: {
            Binds: [`${volumeName}:/workspace`],
            ExtraHosts: ['host.docker.internal:host-gateway'],
            RestartPolicy: { Name: 'unless-stopped' },
            Memory: 4 * 1024 * 1024 * 1024,
            NanoCpus: 2 * 1000 * 1000 * 1000,
            PidsLimit: 512,
          },
          NetworkingConfig: {
            EndpointsConfig: {
              [input.networkName]: {},
            },
          },
        }).catch((error) => {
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

    await docker(['volume', 'create', volumeName]);

    const exists = await this.inspectAgentContainer(containerName);
    if (!exists.exists) {
      const args = [
        'create',
        '--name', containerName,
        '--network', input.networkName,
        '--restart', 'unless-stopped',
        '--add-host', 'host.docker.internal:host-gateway',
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
    if (hasDockerSocket()) {
      await dockerSocketRequest('POST', `/containers/${encodeURIComponent(containerName)}/start`).catch((error) => {
        if (!/already started|status 304/i.test(error instanceof Error ? error.message : String(error))) {
          throw error;
        }
      });
      return;
    }
    await docker(['start', containerName]);
  }

  async stopAgentContainer(containerName: string) {
    assertManagedContainer(containerName);
    if (hasDockerSocket()) {
      await dockerSocketRequest('POST', `/containers/${encodeURIComponent(containerName)}/stop`).catch((error) => {
        if (!/not running|status 304/i.test(error instanceof Error ? error.message : String(error))) {
          throw error;
        }
      });
      return;
    }
    await docker(['stop', containerName]);
  }

  async removeAgentContainer(containerName: string) {
    assertManagedContainer(containerName);
    const inspected = await this.inspectAgentContainer(containerName);
    if (!inspected.exists) {
      return;
    }
    if (inspected.running) {
      throw new Error(`Refusing to remove running container: ${containerName}`);
    }
    if (hasDockerSocket()) {
      await dockerSocketRequest('POST', `/containers/${encodeURIComponent(containerName)}/stop`).catch((error) => {
        if (!/not running|status 304/i.test(error instanceof Error ? error.message : String(error))) {
          throw error;
        }
      });
      await dockerSocketRequest('DELETE', `/containers/${encodeURIComponent(containerName)}`);
      return;
    }
    await docker(['rm', containerName]);
  }

  async inspectAgentContainer(containerName: string): Promise<ContainerStatus> {
    assertManagedContainer(containerName);
    if (hasDockerSocket()) {
      type InspectResponse = {
        Id?: string;
        Name?: string;
        Config?: {
          Image?: string;
        };
        State?: {
          Running?: boolean;
          Health?: { Status?: string };
        };
        HostConfig?: {
          Memory?: number;
          NanoCpus?: number;
          PidsLimit?: number;
        };
        Mounts?: Array<{
          Name?: string;
          Source?: string;
          Destination?: string;
          Type?: string;
        }>;
      };
      const result = await dockerSocketRequest<InspectResponse>(
        'GET',
        `/containers/${encodeURIComponent(containerName)}/json`,
      ).catch((error) => {
        if (!isNotFound(error)) throw error;
        return undefined;
      });

      if (!result) {
        return {
          exists: false,
          running: false,
          containerName,
        };
      }
      return {
        exists: true,
        running: Boolean(result.State?.Running),
        containerId: result.Id,
        containerName: result.Name?.replace(/^\//, '') || containerName,
        health: result.State?.Health?.Status,
        image: result.Config?.Image,
        memoryLimitBytes: result.HostConfig?.Memory,
        nanoCpus: result.HostConfig?.NanoCpus,
        pidsLimit: result.HostConfig?.PidsLimit,
        mounts: result.Mounts?.map((mount) => ({
          name: mount.Name,
          source: mount.Source,
          destination: mount.Destination ?? '',
          type: mount.Type,
        })),
      };
    }

    const result = await docker([
      'inspect',
      '--format',
      '{{json .}}',
      containerName,
    ]).catch(() => undefined);

    if (!result) {
      return {
        exists: false,
        running: false,
        containerName,
      };
    }

    type CliInspectResponse = {
      Id?: string;
      Config?: { Image?: string };
      State?: { Running?: boolean; Health?: { Status?: string } };
      HostConfig?: { Memory?: number; NanoCpus?: number; PidsLimit?: number };
      Mounts?: Array<{ Name?: string; Source?: string; Destination?: string; Type?: string }>;
    };
    const inspected = JSON.parse(result.stdout.trim()) as CliInspectResponse;
    return {
      exists: true,
      running: Boolean(inspected.State?.Running),
      containerId: inspected.Id,
      containerName,
      health: inspected.State?.Health?.Status,
      image: inspected.Config?.Image,
      memoryLimitBytes: inspected.HostConfig?.Memory,
      nanoCpus: inspected.HostConfig?.NanoCpus,
      pidsLimit: inspected.HostConfig?.PidsLimit,
      mounts: inspected.Mounts?.map((mount) => ({
        name: mount.Name,
        source: mount.Source,
        destination: mount.Destination ?? '',
        type: mount.Type,
      })),
    };
  }

  async listManagedAgentContainers(): Promise<ContainerStatus[]> {
    if (hasDockerSocket()) {
      type ContainerListItem = {
        Names?: string[];
      };
      const filters = encodeURIComponent(JSON.stringify({ name: ['xuanzhi-agent-'] }));
      const containers = await dockerSocketRequest<ContainerListItem[]>('GET', `/containers/json?all=true&filters=${filters}`);
      return Promise.all(
        containers
          .map((container) => container.Names?.[0]?.replace(/^\//, ''))
          .filter((name): name is string => Boolean(name))
          .map((name) => this.inspectAgentContainer(name)),
      );
    }

    const result = await docker([
      'ps',
      '-a',
      '--filter',
      'name=xuanzhi-agent-',
      '--format',
      '{{.Names}}',
    ]);
    const names = result.stdout
      .split(/\r?\n/)
      .map((name) => name.trim())
      .filter(Boolean);
    return Promise.all(names.map((name) => this.inspectAgentContainer(name)));
  }
}

function assertManagedContainer(containerName: string) {
  if (!containerName.startsWith('xuanzhi-agent-')) {
    throw new Error(`Refusing to operate unmanaged container: ${containerName}`);
  }
}
