# 服务器化升级与 OpenClaw 容器化可行性说明

更新时间：2026-06-30

## 1. 当前结论

把 `edgexpert-1200` 作为玄知服务器是可行的。

服务器当前能力：

- Ubuntu 24.04.4 LTS，arm64。
- 20 核 ARM CPU。
- 约 121 GiB 内存。
- 约 3.6 TiB 根分区。
- NVIDIA GB10，驱动 580.159.03，CUDA 13.0。
- Docker 29.2.1。
- Docker Compose v5.0.2。
- 已运行 vLLM 容器 `vllm-qwen`。
- 已运行 OpenClaw Gateway user systemd 服务。
- 已运行 Hermes Gateway user systemd 服务。

当前可从 Windows 访问：

```text
SSH: 192.168.50.2:22
vLLM: http://192.168.50.2:8000/v1
OpenClaw Gateway: ws://192.168.50.2:18789
```

vLLM 模型：

```text
Qwen3.6-35B-A3B-NVFP4
```

## 2. 当前项目判断

当前玄知项目仍是：

```text
React Web -> Fastify API -> OpenClaw Gateway -> OpenClaw Agent session
```

代码中仍有明显的旧架构特征：

- `MemoryStore` 作为主要运行态存储。
- `messageService` / `taskService` / `agentRunner` 仍直接理解 OpenClaw。
- `sessionService` 会读取 OpenClaw session 文件。
- 技能路由仍代理 OpenClaw `skills.*`。

这说明当前代码可以部署到服务器上运行，但还不是“通用多 Agent 容器平台”。

## 3. 方向选择

建议正式采用新方向：

```text
玄知平台为中心
OpenClaw / Hermes / OpenCode / 自研 Agent 都是 Runtime 模板
vLLM / Ollama / API Key 都是 Model Provider
每个 Agent 实例一个容器和一个 Volume
```

OpenClaw 不再是平台控制面，而是第一种被适配的 Runtime。

## 4. 单主机 MVP 架构

第一阶段只做单主机：

```text
Browser / Windows
  -> Nginx
      -> Web
      -> API
          -> PostgreSQL
          -> Redis
          -> vLLM model provider
          -> LocalDockerHostRuntime
              -> Agent containers
```

服务器只暴露：

- `80/443`，正式访问。
- `22`，维护。
- `8000`，仅内网或开发期模型 API。
- `18789`，仅开发期 OpenClaw Gateway。

Agent 容器原则：

- 不映射宿主机端口。
- 只加入 Docker 内网。
- 平台通过 Sidecar 访问容器。
- 用户只看到 `agent_id` 和 `session_id`。

## 5. 本次新增文件

本次新增服务器化基础设施草案：

```text
.dockerignore
apps/api/Dockerfile
apps/web/Dockerfile
apps/web/nginx.conf
deploy/docker-compose.server.yml
deploy/nginx/xuanzhi.conf
deploy/openclaw-container/Dockerfile
deploy/openclaw-container/start-openclaw.sh
deploy/openclaw-container/README.md
```

这些文件用于建立部署基线，不会自动替换现有宿主机服务。

## 6. OpenClaw Docker 方案

### 6.1 先按平台方案定位 OpenClaw

根据现有方案，OpenClaw 不应该继续作为玄知平台的控制中心，也不应该作为第一步改造入口。

方案里的主路线是：

```text
平台核心 -> HostRuntime -> Agent 容器 -> Sidecar -> Runtime Adapter -> OpenClaw/OpenCode/Hermes
```

也就是说，OpenClaw 官方 Docker 镜像即使可用，也只是“Runtime 原料”或“调研验证对象”，不能让平台 API 长期直接依赖 OpenClaw Gateway。

现有实施路线明确写了：

1. Phase 0：先把 OpenClaw 直连逻辑收口为 `LegacyOpenClawAdapter`。
2. Phase 1：上 PostgreSQL 和基础控制面。
3. Phase 2：单主机 DockerManager。
4. Phase 3：标准 Sidecar + OpenCode 模板。
5. Phase 4：OpenClaw 容器化迁移。

因此，OpenClaw 容器化不是第一步，而是 Sidecar 标准和 DockerManager 已经成型后的迁移对象。

### 6.2 官方镜像的用途

OpenClaw 官方已经提供 Docker 路线，可以用于调研或作为自制模板的基础参考。

官方推荐镜像：

```text
ghcr.io/openclaw/openclaw:latest
```

官方 Docker Hub 镜像：

```text
openclaw/openclaw:latest
```

常见标签：

```text
latest
main
<version>，例如 2026.6.10
<version>-beta.x
```

用途建议：

1. 用于确认 OpenClaw 在 arm64 Docker 上能正常启动。
2. 用于观察官方容器内的目录、端口、健康检查和状态数据。
3. 用作 `xuanzhi/agent-openclaw` 模板的上游基础镜像候选。
4. 不直接作为平台核心依赖，不绕过 Sidecar。

镜像来源优先级：

1. 调研或模板基础优先使用 `ghcr.io/openclaw/openclaw:<固定版本>`。
2. 如果 GHCR 访问困难，再使用 `openclaw/openclaw:<固定版本>`。
3. 不建议使用社区镜像或不明来源镜像。
4. 自制镜像只用于加装系统依赖、Python 包、浏览器、Sidecar 或企业内网离线部署。

官方 Docker 方案的关键点：

- 官方镜像基于 `node:24-bookworm-slim`。
- Gateway 容器默认监听 `18789`。
- 官方 Compose 包含 `openclaw-gateway` 和 `openclaw-cli` 两个服务。
- 容器内状态路径固定到 `/home/node/.openclaw`。
- Linux Docker Engine 通过 `host.docker.internal:host-gateway` 访问宿主机本地模型服务。
- 健康检查使用 `/healthz`，就绪检查可用 `/readyz`。

### 6.3 我们真正需要的 OpenClaw 模板

目标不是单独跑一个 OpenClaw Gateway 容器，而是制作一个符合玄知平台标准的 Agent 模板：

```text
xuanzhi/agent-openclaw:<version>
  /app/runtime/openclaw
  /app/sidecar
  /workspace
    sessions/
    files/
    memory/
    skills/
    config/
```

容器内进程模型：

```text
supervisor/tini
  -> OpenClaw Gateway 或 Runtime
  -> Xuanzhi Sidecar :8787
```

平台只访问 Sidecar：

```text
GET  /health
GET  /agent/status
POST /agent/chat
GET  /agent/events
GET  /agent/history
POST /agent/config
POST /agent/skills/install
```

Sidecar 内部再连接容器内 OpenClaw Gateway：

```text
Sidecar -> ws://127.0.0.1:18789
```

OpenClaw 协议细节留在 `OpenClawAdapter` 内部。

### 6.4 与官方镜像的关系

如果官方镜像可用，可以这样二次封装：

```dockerfile
FROM ghcr.io/openclaw/openclaw:2026.6.10

USER root
COPY sidecar /app/sidecar
COPY templates/openclaw/start-xuanzhi.sh /app/start-xuanzhi.sh
RUN chmod +x /app/start-xuanzhi.sh

ENV WORKSPACE=/workspace
VOLUME ["/workspace"]
EXPOSE 8787

CMD ["/app/start-xuanzhi.sh"]
```

如果官方镜像不适合二次封装，再用自制镜像：

```text
node:24-bookworm-slim
  + openclaw CLI
  + sidecar
  + /workspace Volume
```

### 6.5 当前可做的安全验证

在不触碰宿主机现有 OpenClaw 服务的前提下，可以做两个只读/隔离验证：

1. 拉官方镜像，映射到 `18790`，确认 arm64 可启动。
2. 不让玄知 API 接它，只记录目录、健康检查、启动参数。

这个验证的目的不是改变实施路线，而是为 Phase 4 制作 `xuanzhi/agent-openclaw` 模板收集事实。

## 7. 可行性风险

### 7.1 镜像拉取风险

服务器临时拉取 `curlimages/curl` 时超时，说明 Docker Hub 或外部 registry 访问可能不稳定。

建议：

- 使用国内镜像源。
- 在有网络的机器构建镜像后 `docker save` / `docker load`。
- 对 vLLM 这类大镜像保留本地镜像缓存。

### 7.2 arm64 兼容风险

服务器是 arm64。所有镜像必须支持：

```text
linux/arm64
```

不能依赖 x86_64 only 二进制。

### 7.3 OpenClaw 当前宿主机安装与容器化差异

当前宿主机 OpenClaw 是 user systemd 服务：

```text
openclaw-gateway.service
```

容器化后，状态目录、token、workspace 路径会变化。迁移时不能直接覆盖现有 `.openclaw`，应先用独立 Volume 测试。

### 7.4 数据层不足

当前 `MemoryStore` 不能支撑服务器长期运行。需要尽快切到 PostgreSQL。

## 8. 推荐实施路线

### P0：服务器部署基线

1. 在服务器同步仓库。
2. 配置 `.env.server`。
3. 构建 `web` 和 `api` 镜像。
4. 用 `deploy/docker-compose.server.yml` 启动 Nginx/Web/API/Postgres/Redis。
5. API 先连接宿主机 OpenClaw Gateway：

   ```text
   ws://host.docker.internal:18789
   ```

6. API 先连接宿主机 vLLM：

   ```text
   http://host.docker.internal:8000/v1
   ```

### P1：持久化升级

1. 新增 PostgreSQL schema。
2. 把账号、session、message、agent 映射从 `MemoryStore` 迁出。
3. 保留 `MemoryStore` 只作为测试夹具。

### P2：RuntimeAdapter 收口

1. 新增 `RuntimeAdapter` 接口。
2. 新增 `LegacyOpenClawAdapter`。
3. `messageService` 不再直接调用 OpenClaw。
4. `taskService` 逐步改成 `RuntimeSessionService`。

### P3：单主机 Docker Agent

1. 新增 `HostRuntime` 接口。
2. 新增 `LocalDockerHostRuntime`。
3. 新增 `agent_templates` 和 `user_agents`。
4. 先运行 fake sidecar 容器。
5. 再运行 OpenClaw runtime 容器。

### P4：Sidecar 与技能安装

1. 定义 Sidecar 标准协议。
2. OpenClaw 容器内加入 Sidecar。
3. 技能安装统一走 Sidecar。
4. Runtime 重启、日志、健康检查统一管理。

### P5：多主机

1. 新增 Host Agent。
2. API 不再挂 Docker socket。
3. 多台服务器注册到 `host_nodes`。
4. Scheduler 调度新 Agent。

## 9. 你的想法是否可以实现

可以实现，而且这台服务器的硬件条件很好。

最现实的成功路径不是一次性重写，而是：

```text
先服务器化当前应用
再持久化数据
再抽 RuntimeAdapter
再把 Agent 逐个容器化
最后扩展多主机 Host Agent
```

这样每一步都有可运行系统，不会中途变成无法演示的大改造。

## 10. OpenClaw 标准 Agent 镜像原型验证记录

已按下一代架构制作标准模板：

```text
templates/openclaw
  agent.json
  Dockerfile
  start.sh
  sidecar/main.mjs
  README.md
```

镜像名：

```text
xuanzhi/agent-openclaw:2026.6.10-prototype.1
```

镜像结构：

```text
agent container
  /app/agent.json
  /app/start.sh
  /app/sidecar/main.mjs
  /workspace
```

运行时进程：

```text
tini
  -> openclaw gateway run --bind loopback --port 18789
  -> node /app/sidecar/main.mjs
```

暴露给平台的端口：

```text
8787
```

OpenClaw Gateway 仅在容器内部监听：

```text
127.0.0.1:18789
```

服务器验证结果：

```text
构建：成功
容器启动：成功
Sidecar /health：成功
Sidecar /agent/status：成功
OpenClaw Gateway：成功
vLLM 模型识别：vllm/Qwen3.6-35B-A3B-NVFP4
聊天：请求进入 OpenClaw CLI，但缺少默认 agent/session 选择，需继续实现 OpenClawAdapter
```

测试容器：

```text
xuanzhi-agent-openclaw-test
```

测试端口：

```text
18790 -> 8787
```

导出的本地镜像文件：

```text
/home/xuanzhi/workspace/project/XuanZhi-Assistant-server-test/artifacts/xuanzhi-agent-openclaw-2026.6.10-prototype.1-linux-arm64.tar
```

大小约：

```text
1.7 GiB
```

这个结果说明：OpenClaw 可以作为标准 Agent 容器模板运行，但还不能把当前最小 Sidecar 当成完整生产适配器。下一步应补齐默认 Agent/session 管理和事件投影。
