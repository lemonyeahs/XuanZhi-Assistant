# 候选 Agent 接入与 Docker 化可行性调研

> 更新时间：2026-06-29
> 目标：评估 OpenClaw、OpenCode、Hermes Agent、NanoClaw 等候选 Runtime 是否适合接入玄知助手通用多 Agent 容器平台，以及 Docker 镜像如何制作和使用。

---

## 1. 总体结论

我们的想法可以实现，但必须坚持一个原则：

> 平台不直接适配每个 Agent 的内部协议。每个 Agent Runtime 都被包装成“Runtime + Sidecar + /workspace Volume”的标准容器。

最推荐的接入顺序：

| 优先级 | Runtime | 判断 |
| --- | --- | --- |
| P0 | OpenClaw | 当前项目已有集成经验，适合作为第一个容器化迁移对象 |
| P1 | OpenCode | 有公开仓库、headless server 和 HTTP API，适合验证“非 OpenClaw Runtime”；官方 Docker 镜像需再确认，建议先自制镜像 |
| P1 | Hermes Agent | 仓库已确认，有官方 Dockerfile/docker-compose、CLI、gateway 和可选 API server，适合做通用个人 Agent 模板 |
| P3 | NanoClaw | 公开资料偏新闻和产品信息，缺少可直接验证的开源仓库/镜像，暂缓进入第一版 |

第一版应该至少接入两个到三个 Runtime：

1. OpenClaw：验证从现有系统迁移。
2. OpenCode：验证平台不是围绕 OpenClaw 设计。
3. Hermes Agent：验证自学习、gateway、多渠道 Agent 是否能纳入同一 Sidecar 合约。

---

## 2. 我们的标准容器模型

每个 Agent 模板最终都应该被构造成同一种形态：

```
agent container
  /app/runtime      上游 Agent Runtime
  /app/sidecar      玄知 Sidecar
  /workspace        用户持久化 Volume

platform api
  -> HTTP 调用 Sidecar
  -> Sidecar 转换为 Runtime 原生协议
```

Sidecar 对平台暴露统一接口：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health` | 健康检查 |
| GET | `/agent/status` | Runtime 状态和能力 |
| POST | `/agent/chat` | 发送消息 |
| GET | `/agent/events` | SSE 事件 |
| GET | `/agent/history` | 历史消息 |
| POST | `/agent/action` | 执行动作、Webhook、扩展调用 |
| POST | `/agent/config` | 更新非敏感配置 |

这样无论底层 Runtime 是 WebSocket、HTTP、CLI 还是本地进程，平台都只认 Sidecar。

---

## 3. OpenClaw

### 3.1 当前状态

当前项目已经深度集成 OpenClaw Gateway：

- 后端启动时连接 OpenClaw WebSocket。
- `agentRunner.ts` 负责创建 Gateway Agent、创建 session、发送消息、消费事件、导入文件。
- `sessionService.ts` 会读取 OpenClaw 磁盘 JSONL 会话。
- 前端和管理页有 OpenClaw 文案和 profile 调试页。

这说明 OpenClaw 是最容易迁移的第一个 Runtime，但也说明它不能继续放在平台核心里。

### 3.2 是否支持我们的想法

支持。它已经证明了：

- 可以创建 Agent。
- 可以维护 session。
- 可以流式返回消息和工具事件。
- 可以读写 workspace。
- 可以映射到玄知现有聊天 UI。

问题是：当前接入方式是“平台直接连 OpenClaw Gateway”，不是“平台连标准 Sidecar”。这需要迁移。

### 3.3 Docker 镜像制作方式

目标镜像：

```
xuanzhi/agent-openclaw:<version>
```

容器内进程：

```
supervisor
  -> openclaw gateway/runtime
  -> xuanzhi-sidecar
```

示例 Dockerfile 草案：

```dockerfile
FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

# 这里替换为真实 OpenClaw 安装方式或复制构建产物
COPY runtime/openclaw /app/runtime/openclaw
COPY sidecar /app/sidecar
COPY templates/agents/openclaw/start.sh /app/start.sh

RUN chmod +x /app/start.sh \
  && useradd -m -u 10001 agent

USER agent
ENV WORKSPACE=/workspace
VOLUME ["/workspace"]
EXPOSE 8787

ENTRYPOINT ["tini", "--"]
CMD ["/app/start.sh"]
```

Sidecar 的 OpenClawAdapter 负责：

- 连接容器内部 OpenClaw Gateway。
- 把 `/agent/chat` 转成 OpenClaw `chat.send`。
- 把 OpenClaw event 转成玄知 `message.delta/tool.started/tool.completed`。
- 把 `/agent/history` 转成读取 OpenClaw session 或调用 Gateway session API。

### 3.4 接入风险

| 风险 | 应对 |
| --- | --- |
| OpenClaw 安装/构建流程未完全固化 | 先制作内部模板，不急着做通用模板 |
| 当前磁盘会话格式专属 | 放到 OpenClawAdapter 内，不进平台核心 |
| 工具事件格式复杂 | 保留现有解析逻辑，但迁入 EventProjector |
| ARM64 支持未知 | 在 DGX Spark 类小主机上必须 buildx 验证 |

---

## 4. OpenCode

### 4.1 公开资料

OpenCode 是开源 AI coding agent，仓库在 `anomalyco/opencode`。注意：旧链接 `sst/opencode` 会重定向到 `anomalyco/opencode`，文档中应使用新仓库名。官方文档说明它可以作为 terminal、desktop app 或 IDE extension 使用，也支持通过 CLI 和 HTTP server 程序化接入。

公开文档显示：

- 可以通过 `npm install -g opencode-ai` 安装。
- 支持 `opencode serve` 启动 headless HTTP server。
- server 默认端口是 `4096`。
- server 暴露 OpenAPI 3.1 spec。
- server 有 session、message、event、file、tool、agent 等 API。
- 可以用 `OPENCODE_SERVER_PASSWORD` 做 Basic Auth。

未确认项：

- 没有在官方文档中确认稳定的官方 Docker 运行方式。
- GitHub 仓库根目录未看到直接可用的 Dockerfile。
- 因此第一版建议我们自己基于 Node/Bun 环境构建 `xuanzhi/agent-opencode` 镜像。

### 4.2 是否支持我们的想法

非常支持。OpenCode 是最适合做第二个 Runtime 的候选。

原因：

- 已有 headless server。
- 已有 HTTP API，不需要我们从 CLI 输出里硬解析。
- 有 SSE 事件接口。
- 有 session/message/file API，和我们的 Sidecar 合约高度匹配。
- 是编码类 Agent，和 OpenClaw 的通用助手定位不同，能证明平台通用性。

### 4.3 Docker 镜像制作方式

有两种方式。

#### 方案 A：如果后续确认官方镜像，则基于官方镜像再加 Sidecar

优点：最接近官方运行环境。当前暂不作为第一选择，因为官方 Docker 镜像和标签策略尚未核实。

```dockerfile
FROM ghcr.io/anomalyco/opencode:latest

WORKDIR /app

USER root
RUN apk add --no-cache nodejs npm tini || true

COPY sidecar /app/sidecar
COPY templates/opencode/start.sh /app/start.sh
RUN chmod +x /app/start.sh

ENV WORKSPACE=/workspace
ENV OPENCODE_HOST=127.0.0.1
ENV OPENCODE_PORT=4096
VOLUME ["/workspace"]
EXPOSE 8787

ENTRYPOINT ["tini", "--"]
CMD ["/app/start.sh"]
```

注意：官方镜像基础发行版未知，上面的 `apk` 只是示意，实际需要根据镜像确认使用 `apk`、`apt` 还是直接拷贝静态 sidecar。

#### 方案 B：从 Node 镜像安装 opencode-ai（推荐）

优点：可控，适合我们统一 ARM64 构建。

```dockerfile
FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates tini \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g opencode-ai

COPY sidecar /app/sidecar
COPY templates/opencode/start.sh /app/start.sh
RUN chmod +x /app/start.sh \
  && useradd -m -u 10001 agent

USER agent
ENV HOME=/home/agent
ENV WORKSPACE=/workspace
ENV OPENCODE_HOST=127.0.0.1
ENV OPENCODE_PORT=4096
VOLUME ["/workspace"]
EXPOSE 8787

ENTRYPOINT ["tini", "--"]
CMD ["/app/start.sh"]
```

`start.sh` 草案：

```bash
#!/usr/bin/env bash
set -euo pipefail

mkdir -p "$WORKSPACE"
cd "$WORKSPACE"

export OPENCODE_SERVER_PASSWORD="${RUNTIME_PASSWORD:-$(cat /workspace/.runtime-password 2>/dev/null || true)}"

opencode serve \
  --hostname 127.0.0.1 \
  --port "${OPENCODE_PORT:-4096}" &

node /app/sidecar/dist/main.js \
  --runtime opencode \
  --runtime-url "http://127.0.0.1:${OPENCODE_PORT:-4096}"
```

### 4.4 Sidecar 适配方式

OpenCodeAdapter 映射：

| Sidecar API | OpenCode API |
| --- | --- |
| `/health` | `GET /global/health` |
| `/agent/status` | `GET /config`、`GET /provider`、`GET /agent` |
| `/agent/chat` | `POST /session` + `POST /session/:id/message` 或 `prompt_async` |
| `/agent/events` | `GET /event` 或 `GET /global/event` |
| `/agent/history` | `GET /session/:id/message` |
| `/agent/action` | command/shell/file/tool API |

### 4.5 接入风险

| 风险 | 应对 |
| --- | --- |
| OpenCode 是编码 Agent，会动 workspace 文件 | 容器 Volume 隔离，默认只能动自己的 `/workspace` |
| 可能需要 Git、语言工具链 | 模板声明能力，基础镜像分 standard/full |
| API 认证是 Basic Auth | Sidecar 内部访问，平台不直接暴露 OpenCode server |
| ARM64 镜像要验证 | 优先用 Node 安装方案 buildx |
| shell 权限较强 | 依赖容器隔离、非 root、资源限制、网络策略 |

---

## 5. Hermes Agent

### 5.1 当前资料状态

Hermes Agent 的仓库已确认：`NousResearch/hermes-agent`。

公开资料显示：

- 项目由 Nous Research 维护，MIT License。
- 主要语言是 Python，同时包含 TypeScript/JavaScript 前端与 TUI 相关代码。
- 提供 CLI：`hermes`。
- 提供 messaging gateway：`hermes gateway`。
- 支持任意模型来源，包括 Nous Portal、OpenRouter、OpenAI 和自定义 endpoint。
- 有内置学习闭环、记忆、技能系统、cron、子 Agent、跨会话搜索等能力。
- 仓库包含官方 `Dockerfile` 和 `docker-compose.yml`。
- Dockerfile 已显式处理 `TARGETARCH`，支持 amd64/arm64 的 s6-overlay 架构映射。
- docker-compose 默认以 gateway 服务运行，挂载 `~/.hermes:/opt/data`。
- gateway 的 API server 默认关闭；如需暴露，需要配置 `API_SERVER_HOST` 和强制的 `API_SERVER_KEY`。

### 5.2 是否支持我们的想法

支持，而且比之前预估更适合。

Hermes 的优势：

| 能力 | 对平台的价值 |
| --- | --- |
| Dockerfile/docker-compose | 可以直接参考官方容器化方式 |
| Gateway | 适合常驻容器模型 |
| CLI/TUI | 可作为调试入口，但平台不应依赖 TUI |
| 学习/记忆/技能 | 适合作为“长期个人 Agent”模板 |
| 多模型来源 | 与我们“本地模型/API 模型双模式”一致 |
| Docker/SSH/Singularity/Modal/Daytona 后端 | 说明它本身也有环境抽象能力 |

主要注意点：

- 我们不能把 Hermes 自己的 gateway 直接暴露给用户公网。
- 应由玄知 Sidecar 在容器内调用 Hermes CLI/gateway/API。
- Hermes 会保存丰富记忆和技能，Volume 边界必须严格。
- 若开启 Hermes API server，必须设置强密钥并只监听容器内网或 localhost。

### 5.3 Docker 镜像制作方式

Hermes 已有官方 Dockerfile，因此有两种方式。

#### 方案 A：直接基于 Hermes 官方镜像/官方 Dockerfile（推荐实验）

如果我们从源码构建：

```bash
docker buildx build \
  --platform linux/arm64 \
  -t xuanzhi/hermes-agent-base:<version> \
  .
```

然后做二次封装：

```dockerfile
FROM xuanzhi/hermes-agent-base:<version>

USER root
COPY sidecar /opt/xuanzhi/sidecar
COPY templates/hermes/start-xuanzhi.sh /opt/xuanzhi/start-xuanzhi.sh
RUN chmod +x /opt/xuanzhi/start-xuanzhi.sh

ENV HERMES_HOME=/workspace/hermes
ENV WORKSPACE=/workspace
VOLUME ["/workspace"]
EXPOSE 8787

ENTRYPOINT ["/init"]
CMD ["/opt/xuanzhi/start-xuanzhi.sh"]
```

#### 方案 B：从 Python 镜像简化构建（仅用于最小实验）

```dockerfile
FROM python:3.12-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

COPY runtime/hermes /app/runtime/hermes
RUN pip install --no-cache-dir -r /app/runtime/hermes/requirements.txt

COPY sidecar /app/sidecar
COPY templates/hermes/start.sh /app/start.sh
RUN chmod +x /app/start.sh \
  && useradd -m -u 10001 agent

USER agent
ENV WORKSPACE=/workspace
VOLUME ["/workspace"]
EXPOSE 8787

ENTRYPOINT ["tini", "--"]
CMD ["/app/start.sh"]
```

但这个方案可能遗漏 Hermes 官方镜像里的 s6-overlay、Node、TUI、dashboard、Playwright、gateway messaging extras 等依赖，不建议作为正式模板。

### 5.4 Sidecar 适配方式

第一版建议先选择最稳的方式：

| Sidecar API | Hermes 适配方式 |
| --- | --- |
| `/health` | 检查 Hermes gateway 进程、配置文件和工作目录 |
| `/agent/status` | 调用 `hermes doctor` 或读取配置 |
| `/agent/chat` | 优先走 Hermes API server；若 API 不稳定，则包装 CLI/gateway |
| `/agent/events` | 从 Hermes gateway/API/日志事件投影 |
| `/agent/history` | 读取 Hermes session/记忆存储，或调用其接口 |
| `/agent/config` | 写入 Hermes config，设置 provider/model/tools |

如果 API server 不满足聊天需求，可采用 CLI 包装：

- Sidecar 启动一个 worker。
- `/agent/chat` 写入输入文件或 stdin。
- worker 调用 Hermes CLI。
- Sidecar 捕获 stdout/stderr。
- Sidecar 把输出转成 `message.delta/message.completed`。

### 5.5 接入风险

| 风险 | 应对 |
| --- | --- |
| Hermes 功能很多，镜像较重 | 先做 `gateway + sidecar` 模板，不默认启 dashboard |
| API server 默认关闭 | 由模板显式启用，并强制 `API_SERVER_KEY` |
| 它本身也能管理 Docker/SSH 后端 | 第一版禁用或限制这些后端，避免嵌套逃逸 |
| 自学习/自动创建技能可能越权 | 限制技能写入目录和网络 |
| Python/Node/Playwright 依赖较多 | 优先复用官方 Dockerfile，做 ARM64 buildx 验证 |

---

## 6. NanoClaw

### 6.1 当前资料状态

NanoClaw 目前公开检索到的资料主要来自媒体报道。报道提到它是 OpenClaw 竞品、轻量、安全、曾开源并发在 Hacker News，也提到 Docker、Vercel、Monday.com 等参与融资。但我没有找到可直接验证的官方 GitHub 仓库、Docker 镜像或稳定 API 文档。

因此，NanoClaw 暂时不适合列为第一版可交付 Runtime。

### 6.2 是否支持我们的想法

从产品描述看，NanoClaw 如果确实是轻量、安全、面向企业部署的 Agent，那么理念上很适合我们的平台。

但工程上必须先确认：

- 是否真的开源。
- 是否有官方 Docker 镜像。
- 是否有 headless API。
- 是否支持 ARM64。
- 是否允许自托管。
- 是否能把工作区固定到 `/workspace`。

### 6.3 可能的接入方式

如果拿到 NanoClaw 镜像：

```dockerfile
FROM nanoclaw/runtime:<version>

COPY sidecar /app/sidecar
COPY templates/nanoclaw/start.sh /app/start.sh

ENV WORKSPACE=/workspace
VOLUME ["/workspace"]
EXPOSE 8787

CMD ["/app/start.sh"]
```

如果它有 HTTP API，Sidecar 适配成本低；如果只有产品 SaaS API，则不符合“用户容器内资源隔离”的第一版目标。

### 6.4 接入风险

| 风险 | 应对 |
| --- | --- |
| 公开资料不足 | 暂缓，等仓库和镜像确认 |
| 可能不是纯本地自托管 | 不进入默认模板 |
| License/商业条款未知 | 法务/项目负责人确认 |
| API 不稳定 | 只做实验模板 |

---

## 7. Docker 模板标准

每个 Runtime 都应该有一个模板目录：

```
templates/
  opencode/
    agent.json
    Dockerfile
    start.sh
    sidecar-adapter.md
  openclaw/
    agent.json
    Dockerfile
    start.sh
  hermes/
    agent.json
    Dockerfile
    start.sh
```

`agent.json` 标准：

```json
{
  "id": "opencode-standard",
  "name": "OpenCode 标准版",
  "runtimeType": "opencode",
  "version": "1.0.0",
  "image": "xuanzhi/agent-opencode:1.0.0",
  "architectures": ["linux/arm64", "linux/amd64"],
  "sidecarProtocolVersion": 1,
  "category": "coding",
  "capabilities": ["chat", "files", "shell", "git", "sessions"],
  "resourcePolicy": {
    "minCpu": 1,
    "maxCpu": 4,
    "minMemoryMb": 1024,
    "maxMemoryMb": 8192,
    "diskQuotaGb": 20,
    "gpuMode": "none"
  },
  "modelPolicy": {
    "supportsLocal": true,
    "supportsApi": true,
    "requiredSecrets": ["LLM_API_KEY"]
  },
  "networkPolicy": {
    "mode": "limited",
    "allowedDomains": ["api.openai.com", "api.anthropic.com"]
  }
}
```

---

## 8. Docker 运行方式

平台部署用户 Agent 时：

```bash
docker volume create xuanzhi-agent-<agentId>

docker run -d \
  --name xuanzhi-agent-<agentId> \
  --network xuanzhi-agent-net \
  --memory 4g \
  --cpus 2 \
  --pids-limit 512 \
  --restart no \
  -v xuanzhi-agent-<agentId>:/workspace \
  -e XUANZHI_AGENT_ID=<agentId> \
  -e XUANZHI_API_URL=http://api:3000 \
  -e XUANZHI_TOKEN=<sidecar-token> \
  -e MODEL_PROVIDER=<provider> \
  xuanzhi/agent-opencode:1.0.0
```

平台只访问 Sidecar：

```bash
curl http://xuanzhi-agent-<agentId>:8787/health
curl -X POST http://xuanzhi-agent-<agentId>:8787/agent/chat
```

---

## 9. DGX Spark 类小主机适配

由于目标硬件是 Arm64 + 单 GPU + 统一内存的小主机，所有模板必须满足：

- 支持 `linux/arm64`。
- 不默认下载 x86_64 二进制。
- 不要求宿主机 GUI。
- 不要求 privileged。
- GPU 使用必须显式声明。
- 默认先支持 API 模型，本地模型作为可选能力。

构建命令：

```bash
docker buildx build \
  --platform linux/arm64 \
  -t xuanzhi/agent-opencode:1.0.0-arm64 \
  templates/opencode
```

多架构构建：

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t xuanzhi/agent-opencode:1.0.0 \
  --push \
  templates/opencode
```

---

## 10. 可行性判断

### 10.1 技术上是否能实现

能实现。

关键原因：

- Docker 可以提供每用户/每 Agent 的隔离边界。
- Sidecar 可以把不同 Agent 的协议差异收束到模板内部。
- OpenCode 已经有 HTTP server 和 Docker 运行方式，证明这条路线可行。
- 当前项目已有聊天、SSE、文件空间和 OpenClaw 事件投影经验。

### 10.2 最大工程难点

| 难点 | 说明 |
| --- | --- |
| Runtime 差异大 | 有的是 HTTP，有的是 CLI，有的是 WebSocket |
| 消息流统一 | 不同 Agent 的流式事件、工具调用、历史格式都不同 |
| 权限隔离 | 编码类 Agent 会执行 shell，必须依赖容器边界 |
| ARM64 兼容 | DGX Spark 类小主机要求镜像和依赖支持 Arm64 |
| 模型接入 | 本地模型和 API 模型要统一配置和计量 |
| 文件边界 | 平台文件空间和容器工作区要区分清楚 |

### 10.3 推荐落地路径

1. 先实现 Sidecar 协议和 SidecarClient。
2. 先做 OpenCode 模板，因为它已有 HTTP server。
3. 再把现有 OpenClaw 接入迁成 OpenClaw 模板。
4. 基于 `NousResearch/hermes-agent` 做 Hermes 最小模板验证。
5. NanoClaw 等公开信息不足的 Runtime 暂缓。

---

## 11. 参考资料

- OpenCode GitHub：`https://github.com/anomalyco/opencode`
- OpenCode Docs：`https://opencode.ai/docs`
- OpenCode Server Docs：`https://opencode.ai/docs/server`
- OpenCode CLI Docs：`https://opencode.ai/docs/cli`
- Hermes Agent GitHub：`https://github.com/NousResearch/hermes-agent`
- Hermes Agent Dockerfile：`https://github.com/NousResearch/hermes-agent/blob/main/Dockerfile`
- Hermes Agent docker-compose：`https://github.com/NousResearch/hermes-agent/blob/main/docker-compose.yml`
- NanoClaw 新闻资料：Business Insider 关于 NanoClaw 融资和产品定位的报道
