# 部署运维

用途：记录当前 Docker 栈、健康检查、运行验收和开发运维入口。

## 当前基线

默认完整栈入口：

```text
http://localhost:8080
```

默认 Compose 不启动共享 `openclaw-sidecar`。共享 sidecar 只用于开发 profile：

```powershell
docker compose -f deploy/docker-compose.server.yml --profile dev-sidecar up -d openclaw-sidecar
```

正式检查应看到：

```text
nginx / web / api / postgres / redis running
至少一个 xuanzhi-agent-agent_<id> 专属 Agent 容器 healthy
没有默认运行 xuanzhi-platform-openclaw-sidecar-1
```

## 常用验证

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
