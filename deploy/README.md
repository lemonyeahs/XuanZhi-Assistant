# 玄知服务器部署说明

本目录用于把玄知后端和前端部署到 Linux 主机。

当前目标是服务器化基线：

```text
Nginx -> Web
      -> API
API -> openclaw-sidecar
API -> 宿主机 vLLM
```

旧的宿主机 OpenClaw Gateway 只作为兼容入口保留。新功能优先走 Sidecar Runtime。

## 1. 环境

目标主机可以是一体机、开发者自己的 Linux 主机，或本机 Docker 环境。下面的地址只作为部署者本机示例，不是项目默认值：

```text
http://<server-lan-ip>:8080
```

宿主机已有服务：

```text
vLLM: http://127.0.0.1:8000/v1
```

Compose 会默认构建并启动 `openclaw-sidecar` 服务。开发者也可以用 `XUANZHI_AGENT_SIDECAR_URL` 指向自己的测试 sidecar。

## 2. 配置

复制配置：

```bash
cp deploy/.env.server.example deploy/.env.server
```

至少修改：

```text
XUANZHI_API_TOKEN
POSTGRES_PASSWORD
```

服务器基线推荐把 API 默认切到 Compose 内置 sidecar：

```text
XUANZHI_RUNTIME_DEFAULT=sidecar
XUANZHI_RUNTIME_CONTAINERS=true
XUANZHI_AGENT_SIDECAR_URL=http://openclaw-sidecar:8787
OPENCLAW_AUTO_START=false
OPENCLAW_WS_URL=
```

如果开发者使用自己 host 端口映射的 sidecar，可以改成：

```text
XUANZHI_AGENT_SIDECAR_URL=http://host.docker.internal:<sidecar-host-port>
```

开发期可保持：

```text
XUANZHI_CORS_ORIGIN=*
```

生产期建议改成实际域名。

## 3. 启动

```bash
docker compose --env-file deploy/.env.server -f deploy/docker-compose.server.yml up -d --build
```

访问：

```text
http://<server-lan-ip>:8080
```

检查设备信息：

```bash
curl http://127.0.0.1:8080/.well-known/xuanzhi-device
curl http://127.0.0.1:8080/api/device/info
docker compose --env-file deploy/.env.server -f deploy/docker-compose.server.yml exec openclaw-sidecar \
  node -e "fetch('http://127.0.0.1:8787/health').then(r=>r.text()).then(console.log)"
```

sidecar 模式下设备信息应包含：

```text
runtime.mode=sidecar
runtime.sidecarUrl=http://openclaw-sidecar:8787
gateway.enabled=false
```

标准验收：

```bash
bash deploy/smoke-sidecar-runtime.sh
bash deploy/smoke-host-runtime-api.sh
bash deploy/smoke-openclaw-sidecar-chat.sh
```

三个脚本都针对当前 `http://127.0.0.1:8080` Compose 平台，不会启动临时 API，也不依赖历史手工 `18790` sidecar。需要验证远程地址时可以覆盖：

```bash
XUANZHI_SMOKE_BASE_URL=http://<server-lan-ip>:8080 bash deploy/smoke-openclaw-sidecar-chat.sh
```

## 4. 客户端连接

### 浏览器 / PWA

直接访问：

```text
http://<server-lan-ip>:8080
```

正式移动端建议使用 HTTPS、Tailscale Serve、Cloudflare Tunnel 或 Caddy。

### 桌面 App 壳

后续桌面壳连接页可以探测：

```text
GET /.well-known/xuanzhi-device
```

获得 `apiBaseUrl`、设备名、模型和 Runtime 状态。`gateway` 字段仅用于兼容旧宿主机 OpenClaw Gateway，不应作为新客户端判断聊天能力的主依据。

### 内置前端 + 远程 API

前端支持运行时配置：

```js
window.__XUANZHI_RUNTIME_CONFIG__ = {
  apiBaseUrl: 'http://<server-lan-ip>:8080'
};
```

也可以替换：

```text
apps/web/public/runtime-config.js
apps/web/public/runtime-config.json
```

## 5. OpenClaw Agent 容器模板

标准 OpenClaw Agent 容器模板在：

```text
templates/agents/openclaw
```

它符合下一代结构：

```text
Agent Container -> Sidecar :8787 -> OpenClaw Runtime
```

当前模板已在服务器上验证：

```text
xuanzhi/agent-openclaw:2026.6.10-baseline
```

## 6. 注意事项

- 不要让浏览器或 App 直接访问 OpenClaw Gateway。
- 不要在生产环境长期使用 `XUANZHI_CORS_ORIGIN=*`。
- 不要让普通用户指定 Docker image。
- 当前 Compose 中 PostgreSQL/Redis 已准备好，但后端代码还未完成 PostgreSQL 替换，后续需要继续迁移。
- 当前 `openclaw-sidecar` 是 Compose 基线容器，用于保证产品可用；它还不是最终“一用户一容器”实现。

更多协作说明见：

```text
docs/基础设施与协作开发交接.md
```
