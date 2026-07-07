# 本地 Docker 完整栈开发验证

本文记录如何在开发电脑上用 Docker 跑起玄知完整平台，用于在本地完成修改、验证 UI/API/Sidecar/Agent 容器链路后，再部署到一体机。

## 1. 目标

本地验证目标是跑起以下服务：

```text
nginx -> web -> api -> postgres / redis
                         -> openclaw-sidecar
                         -> 用户独立 Agent 容器
```

验证通过后，本地开发流程可以变成：

```text
本地改代码
  -> 本地单元测试和构建
  -> 本地 Docker 完整栈验证
  -> 再同步和部署到一体机
```

这样可以减少直接在一体机上边改边部署造成的回归风险。

## 2. 前置条件

Windows 本机需要：

```text
Docker Desktop 正常运行
当前用户可以访问 Docker Engine
项目依赖已安装
```

如果普通 PowerShell 里执行：

```powershell
docker version
```

出现类似：

```text
permission denied while trying to connect to the docker API at npipe:////./pipe/docker_engine
```

说明当前终端没有 Docker Engine 访问权限。可检查：

- Docker Desktop 是否已启动。
- 当前 Windows 用户是否在 `docker-users` 组。
- 是否需要用管理员权限运行终端。
- `C:\Users\<用户名>\.docker\config.json` 是否有读取权限。

## 3. 启动完整栈

在仓库根目录执行：

```powershell
docker compose -f deploy\docker-compose.server.yml up -d --build
```

首次构建会下载较大的基础镜像和依赖，尤其是：

```text
ghcr.io/openclaw/openclaw:2026.6.10
node:24-bookworm-slim
postgres:16
redis:7
nginx:1.27-alpine
```

首次构建可能需要数分钟，出现长时间下载、解压和 pnpm install 是正常现象。

## 4. 重要构建注意事项

Docker 构建上下文不能包含本机工作区的 `node_modules`，否则 Windows 本地依赖可能覆盖容器内 Linux 依赖，导致容器里找不到 `typescript/bin/tsc`。

`.dockerignore` 必须包含：

```text
node_modules
**/node_modules
.pnpm-store
**/.pnpm-store
dist
apps/*/dist
packages/*/dist
```

如果看到类似错误：

```text
Cannot find module '/app/packages/shared/node_modules/typescript/bin/tsc'
```

优先检查 `.dockerignore` 是否递归忽略了所有 workspace 下的 `node_modules`。

## 5. 查看服务状态

```powershell
docker compose -f deploy\docker-compose.server.yml ps
```

期望看到：

```text
nginx                 Up
web                   Up
api                   Up
postgres              Up
redis                 Up
openclaw-sidecar      Up (healthy)
```

访问入口：

```text
http://127.0.0.1:8080
```

## 6. 基础健康检查

检查 Web：

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080
```

检查 API 日志：

```powershell
docker compose -f deploy\docker-compose.server.yml logs --tail=80 api
```

期望日志包含：

```text
Xuanzhi API listening on http://0.0.0.0:3000
```

检查共享 Sidecar：

```powershell
docker compose -f deploy\docker-compose.server.yml exec -T openclaw-sidecar sh -lc "curl -fsS http://127.0.0.1:8787/health"
```

期望返回：

```json
{
  "ok": true,
  "runtimeType": "openclaw"
}
```

## 7. 验证用户独立 Agent 容器

注册一个本地测试账号后，当前配置会自动创建并启动一个独立 Agent 容器。

注册请求示例：

```powershell
$body = @{
  username = 'localtest'
  password = 'localtest123'
  name = '本地测试'
} | ConvertTo-Json

Invoke-RestMethod `
  -Uri http://127.0.0.1:8080/api/auth/register `
  -Method Post `
  -ContentType 'application/json' `
  -Body $body
```

响应中应包含：

```text
agent.containerName
agent.sidecarUrl
agentProvisioning.status = started
```

查看 Agent 容器：

```powershell
docker ps --filter name=xuanzhi-agent- --format "table {{.Names}}\t{{.Status}}\t{{.Image}}"
```

期望该容器状态为：

```text
Up ... (healthy)
```

## 8. 验证技能安装

登录并安装技能：

```powershell
$loginBody = @{
  username = 'localtest'
  password = 'localtest123'
} | ConvertTo-Json

$login = Invoke-RestMethod `
  -Uri http://127.0.0.1:8080/api/auth/login `
  -Method Post `
  -ContentType 'application/json' `
  -Body $loginBody

$headers = @{ Authorization = "Bearer $($login.token)" }

Invoke-RestMethod `
  -Uri http://127.0.0.1:8080/api/skills/catalog `
  -Headers $headers

Invoke-RestMethod `
  -Uri http://127.0.0.1:8080/api/skills/catalog/email-drafting-assistant `
  -Headers $headers

Invoke-RestMethod `
  -Uri "http://127.0.0.1:8080/api/agents/$($login.agent.id)/skills/install" `
  -Method Post `
  -Headers $headers `
  -ContentType 'application/json' `
  -Body (@{ slug = 'email-drafting-assistant' } | ConvertTo-Json)
```

进入 Agent 容器验证文件：

```powershell
docker exec <agent-container-name> sh -lc "ls -la /workspace/config /workspace/skills/email-drafting-assistant && cat /workspace/config/skills.json && sed -n '1,80p' /workspace/skills/email-drafting-assistant/SKILL.md"
```

期望看到：

```text
/workspace/config/skills.json
/workspace/skills/email-drafting-assistant/SKILL.md
/workspace/skills/email-drafting-assistant/skill.json
```

这说明技能确实安装进了用户自己的 Agent 容器，而不是只存在于平台 API 内存中。

## 9. 停止本地栈

停止服务但保留数据卷：

```powershell
docker compose -f deploy\docker-compose.server.yml down
```

如果需要完全清理本地测试数据卷，必须确认不再需要本地测试账号和 Agent 数据后再执行：

```powershell
docker compose -f deploy\docker-compose.server.yml down -v
```

## 10. 当前验证结论

本地 Docker 完整栈是可行的，已验证：

```text
Web 可访问
API 正常启动
openclaw-sidecar healthy
注册账号会创建独立 Agent 容器
Agent 容器 healthy
技能目录接口可用
技能详情接口可用
技能可安装到用户 Agent 容器
skills.json 和 SKILL.md 会真实写入 /workspace
```

后续建议把“本地 Docker 完整栈验证”作为部署一体机前的固定步骤。
