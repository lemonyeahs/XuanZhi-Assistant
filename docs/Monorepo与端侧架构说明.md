# Monorepo 与端侧架构说明

更新时间：2026-07-02

## 1. 是否把所有内容放在一个仓库

当前阶段建议使用 monorepo，把服务器端、用户端、共享协议、部署配置、Agent 模板和文档放在一个仓库里。

这样做可行，原因是：

```text
1. 前后端共享类型需要同步演进。
2. Docker/Sidecar/部署配置必须和 API 运行时协议同步。
3. 当前团队还在快速验证架构，单仓库更容易整体重构。
4. 后续 CI 可以一次性构建 web、api、agent template 和 smoke test。
```

但 monorepo 不能变成“所有东西混在一起”。必须保持清晰边界：

```text
apps/api        服务器端
apps/web        用户端 Web/PWA
packages/shared 前后端共享协议
deploy          部署和运维配置
templates       Agent 容器模板
plugins         平台插件或 Runtime 回传插件
docs            当前架构和协作说明
```

未来如果桌面客户端或移动客户端变大，可以继续放在 monorepo：

```text
apps/desktop
apps/mobile
```

等它们生命周期、发布节奏、团队边界明显独立后，再考虑拆仓库。

## 2. 不要写死个人静态 IP

项目配置和文档不能把某个人的一体机 IP 当成默认值。

推荐写法：

```text
<server-lan-ip>
<sidecar-host-port>
<model-host-port>
```

每个开发者自己的 `.env` 或 `deploy/.env.server` 再填实际值：

```text
XUANZHI_PUBLIC_BASE_URL=http://<server-lan-ip>:8080
XUANZHI_AGENT_SIDECAR_URL=http://host.docker.internal:<sidecar-host-port>
XUANZHI_MODEL_BASE_URL=http://host.docker.internal:8000/v1
```

演示一体机的静态 IP 只能作为私有配置或示例，不进入通用默认配置。

## 3. 开发者如何使用自己的 Docker/OpenClaw Sidecar

开发者可以不访问演示一体机，自己启动一个 OpenClaw sidecar 测试容器。

### 3.1 Host 端口映射方式

适合本机快速测试：

```bash
docker volume create xuanzhi-agent-openclaw-dev

docker run -d \
  --name xuanzhi-agent-openclaw-dev \
  --memory 4g \
  --cpus 2 \
  --pids-limit 512 \
  --restart unless-stopped \
  -p <sidecar-host-port>:8787 \
  -v xuanzhi-agent-openclaw-dev:/workspace \
  --add-host host.docker.internal:host-gateway \
  -e MODEL_BASE_URL=http://host.docker.internal:8000/v1 \
  -e MODEL_NAME=Qwen3.6-35B-A3B-NVFP4 \
  -e MODEL_API_KEY=EMPTY \
  xuanzhi/agent-openclaw:2026.6.10-prototype.5
```

然后在 `deploy/.env.server` 或本地 `.env` 中配置：

```text
XUANZHI_RUNTIME_DEFAULT=sidecar
XUANZHI_AGENT_SIDECAR_URL=http://host.docker.internal:<sidecar-host-port>
```

### 3.2 同 Docker 网络方式

适合接近正式部署：

```text
api container
  -> http://openclaw-sidecar:8787
openclaw-sidecar container
  -> /workspace volume
```

配置：

```text
XUANZHI_RUNTIME_DEFAULT=sidecar
XUANZHI_AGENT_SIDECAR_URL=http://openclaw-sidecar:8787
```

后续基础设施升级会把这个方式作为推荐基线。

当前服务器 Compose 已经内置 `openclaw-sidecar` 服务。开发者只有在需要替换 Runtime 或调试不同镜像时，才需要把 `XUANZHI_AGENT_SIDECAR_URL` 改到自己的 host-mapped sidecar。

### 3.3 没有真实 OpenClaw 时

可以做 fake sidecar，接口保持一致：

```text
GET  /health
GET  /agent/status
POST /agent/chat
```

这样前端、API、数据库、权限和任务状态都能开发，只有 Runtime 结果是模拟的。

## 4. 服务器端目标架构

服务器端负责所有可信执行和数据管理：

```text
Nginx
  -> Web 静态资源
  -> API

API
  -> Auth/RBAC
  -> UserAgentService
  -> RuntimeSessionService
  -> MessageService
  -> FileService
  -> AgentOrchestrator
  -> HostRuntime

Data
  -> PostgreSQL
  -> Redis
  -> File/Object Storage

Runtime
  -> Agent Sidecar containers
  -> vLLM or external model providers
```

服务器端代码目录：

```text
apps/api
deploy
templates
plugins
```

服务器端不应该信任前端传来的 `userId`、`agentId`、`containerId`。所有资源归属必须后端校验。

## 5. 用户端目标架构

用户端只负责体验和发起请求：

```text
Browser/PWA/Desktop Shell/Mobile Shell
  -> Web UI
  -> API Client
  -> SSE/Event stream
```

用户端代码目录：

```text
apps/web
```

后续可新增：

```text
apps/desktop
apps/mobile
```

用户端不能直接访问：

```text
Docker socket
PostgreSQL
Redis
OpenClaw Gateway
Agent container internal port
vLLM raw endpoint
```

## 6. 共享层

共享层只放稳定协议和跨端类型：

```text
packages/shared
```

可以放：

```text
User
Agent
Task/RuntimeSession
Message
FileAsset
StreamEvent
API DTO
```

不应该放：

```text
Fastify 实现
React 组件
Docker 操作
Node-only 文件系统逻辑
```

## 7. 当前文件占比

当前主要文件约 205 个，粗略分布：

```text
apps        约 140 个，主要业务代码
docs        约 32 个，架构和协作文档
deploy      约 13 个，部署和 smoke
plugins     约 6 个，OpenClaw/玄知插件
templates   约 5 个，Agent 容器模板
packages    约 3 个，共享协议包
```

业务代码里再按目录区分：

```text
apps/api = 服务器端
apps/web = 用户端
packages/shared = 共享协议
deploy/templates = 基础设施和 Runtime 模板
```

## 8. 当前推荐协作规则

```text
1. 所有端都在 monorepo 里开发，但目录边界必须清晰。
2. 个人 IP、端口和 token 只进 .env，不进代码默认值。
3. 新功能先定义 shared 类型，再分别实现 api/web。
4. Runtime 相关能力只能通过 AgentOrchestrator/Sidecar/HostRuntime 进入。
5. 客户端不能绕过 API 直接连容器或模型服务。
6. 部署配置必须支持开发者自己的 Docker/OpenClaw sidecar。
```
