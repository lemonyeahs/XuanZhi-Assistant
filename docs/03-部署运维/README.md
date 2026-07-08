# 部署运维

用途：记录当前 Docker 栈、健康检查、运行验收和开发运维入口。

## 当前基线

默认完整栈入口：

```text
http://localhost:8080
```

平台 Compose 只负责启动平台服务：

```text
nginx / web / api / postgres / redis
```

Agent 运行时由 API 按 Agent 动态创建和启动。每个 Agent 都有自己的容器、sidecar 和 workspace volume：

```text
xuanzhi-agent-agent_<id> -> http://xuanzhi-agent-agent_<id>:8787 -> xuanzhi-agent-workspace-agent_<id>
```

不再启动共享 `openclaw-sidecar`，也不再使用 `dev-sidecar` profile 作为开发或验收入口。

## 正式检查

应看到：

```text
nginx / web / api / postgres / redis running
至少一个 xuanzhi-agent-agent_<id> 专属 Agent 容器 healthy
没有 xuanzhi-platform-openclaw-sidecar-1
```

常用命令：

```powershell
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
node --check templates\agents\openclaw\sidecar\main.mjs
corepack pnpm --filter @xuanzhi/api build
corepack pnpm --filter @xuanzhi/web build
corepack pnpm test:mojibake
```

Agent 容器内 sidecar 验收：

```text
GET  /health
GET  /agent/status
GET  /agent/skills
GET  /agent/extensions
GET  /agent/capabilities
POST /agent/extensions/invoke
```

如需手动调试 sidecar 协议，应临时创建一个一次性的专属 Agent 测试容器，绑定独立 volume，并在调试完成后删除容器。不要复用平台或其他用户的 Agent 容器。

## 开发端口

当前 Windows 本地开发默认只启动前端：

```powershell
pnpm run dev
```

该命令等价于 `pnpm run dev:web`，打开 `http://127.0.0.1:5173/`。当前 Docker 后端占用 `127.0.0.1:3000`，前端 `/api` 代理会连接这个 Docker API。

启动或刷新 Docker 后端使用：

```powershell
pnpm run dev:api
```

启动完整 Docker 栈使用：

```powershell
pnpm run dev:docker
```

不要把宿主机本地 `apps/api dev` 作为默认开发后端。详见 `开发端口与启动方式.md`。
