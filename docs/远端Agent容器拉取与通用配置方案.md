# 远端 Agent 容器拉取与通用配置方案

更新时间：2026-07-02

本文说明远端开发者或一体机如何快速拉取 Agent Docker 镜像、启动容器，并用统一方式配置容器内 Agent。OpenClaw 只是第一个模板，后续新 Agent 必须复用同一套流程。

## 1. 核心原则

```text
镜像：公共模板，所有用户可共用
容器：某个用户的某个 Agent 实例
volume：该 Agent 实例的独立 /workspace
sidecar：容器内统一 HTTP 协议适配层
```

平台后端不直接写 OpenClaw 私有配置。后端只调用统一接口：

```text
POST /agent/configure
GET  /health
GET  /agent/status
POST /agent/chat/stream
```

每一种 Agent 自己在 sidecar 内把通用配置转换成自己的文件、system prompt、memory 或 runtime config。

## 2. 快速拉取与启动

远端机器只需要有 Docker，并能访问镜像仓库。

```bash
docker network create xuanzhi-agent-net 2>/dev/null || true
docker pull xuanzhi/agent-openclaw:2026.6.10-baseline
docker volume create xuanzhi-agent-workspace-demo

docker run -d \
  --name xuanzhi-agent-demo \
  --network xuanzhi-agent-net \
  --memory 4g \
  --cpus 2 \
  --pids-limit 512 \
  --restart unless-stopped \
  -v xuanzhi-agent-workspace-demo:/workspace \
  --add-host host.docker.internal:host-gateway \
  -e XUANZHI_AGENT_ID=agent_demo \
  -e XUANZHI_TEMPLATE_ID=openclaw-standard \
  -e MODEL_PROVIDER=openai-compatible \
  -e MODEL_BASE_URL=http://host.docker.internal:8000/v1 \
  -e MODEL_NAME=Qwen3.6-35B-A3B-NVFP4 \
  xuanzhi/agent-openclaw:2026.6.10-baseline
```

检查：

```bash
docker exec xuanzhi-agent-demo node -e "fetch('http://127.0.0.1:8787/health').then(r=>r.json()).then(console.log)"
docker exec xuanzhi-agent-demo node -e "fetch('http://127.0.0.1:8787/agent/status').then(r=>r.json()).then(console.log)"
```

正式平台部署时不映射宿主机端口。API 和 Agent 容器在同一个 `xuanzhi-agent-net` 网络里，API 通过容器名访问：

```text
http://xuanzhi-agent-<agentId>:8787
```

## 3. 后端自动拉取策略

模板字段包含：

```json
{
  "id": "openclaw-standard",
  "image": "xuanzhi/agent-openclaw:2026.6.10-baseline",
  "imagePullPolicy": "if-not-present"
}
```

当前支持：

```text
if-not-present  本地没有镜像时拉取，推荐默认值
always          每次创建容器前尝试拉取最新版
never           只使用本地镜像，适合离线或本地开发
```

远端开发者如果访问不到一体机，也可以在自己的 Docker 环境里按同样模板运行，只要 sidecar 实现统一协议即可接入后端测试。

## 4. 通用配置接口

请求：

```http
POST /agent/configure
content-type: application/json
```

```json
{
  "agentId": "agent_xxx",
  "templateId": "openclaw-standard",
  "profile": {
    "version": 1,
    "agentName": "我的 Agent",
    "identity": {
      "displayName": "用户名称",
      "role": "研究员",
      "organization": "团队",
      "researchFields": ["密码协议"],
      "experience": "intermediate"
    },
    "requirements": {
      "tone": "工程务实",
      "depth": "标准分析",
      "language": "zh-CN",
      "autoMode": true,
      "expertDomains": ["密码协议"]
    },
    "access": {
      "role": "user",
      "isolatedWorkspace": true
    }
  },
  "model": {
    "provider": "openai-compatible",
    "baseUrl": "http://host.docker.internal:8000/v1",
    "name": "Qwen3.6-35B-A3B-NVFP4"
  },
  "files": [
    {
      "name": "USER.md",
      "content": "可选，由后端或模板生成"
    }
  ]
}
```

响应：

```json
{
  "ok": true,
  "workspace": "/workspace",
  "written": ["USER.md", "AGENTS.md", "config/xuanzhi-runtime.json"]
}
```

OpenClaw 模板会把配置写成：

```text
/workspace/USER.md
/workspace/AGENTS.md
/workspace/IDENTITY.md
/workspace/SOUL.md
/workspace/config/xuanzhi-runtime.json
```

其它 Agent 可以写成自己的格式，但必须接收同一份 `profile/model/files` payload。

## 5. 新 Agent 接入要求

新模板目录：

```text
templates/agents/<agent-name>/
  Dockerfile
  start.sh
  agent.json
  sidecar/main.mjs
```

必须实现：

```text
GET  /health
GET  /agent/status
POST /agent/configure
POST /agent/chat/stream
POST /agent/chat        可选兼容
```

必须使用：

```text
/app       公共程序层，不存用户数据
/workspace 用户 Agent 独立数据，由 volume 挂载
```

不允许把用户 profile、文件、会话、记忆写进镜像层。

## 6. 当前一体机状态

当前真实用户创建的旧容器：

```text
xuanzhi-agent-agent_5643ec2a-a1ed-499d-a95d-53cc7dbc4f0f
```

它是在 `POST /agent/configure` 和 Agent 持久化修复前创建的，因此 Docker 里存在，但平台持久化记录里没有对应 Agent。处理方式二选一：

```text
1. 保留容器，只作为人工观察对象，不进入管理员后台。
2. 用户重新注册/初始化一个新 Agent，让平台按新流程创建、配置、持久化。
```

不建议手工把旧容器硬塞回平台记录，除非能确认原始用户、profile 和权限归属。
