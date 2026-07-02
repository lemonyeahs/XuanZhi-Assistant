# 玄知助理

玄知助理当前主线是一个多用户、多 Agent 的容器化工作台。目标不是只接入 OpenClaw，而是建立一套统一后端，让 OpenClaw、OpenCode、专业领域 Agent 等都能通过同一套 Sidecar Runtime 协议接入。

## 当前链路

```text
用户浏览器
  -> nginx :8080
  -> web 前端
  -> api 统一后端
  -> AgentOrchestrator
  -> Agent Sidecar :8787
  -> 具体 Runtime：OpenClaw / 后续其它 Agent
  -> 模型服务：OpenAI-compatible / vLLM
```

当前一体机 Compose 基线仍使用共享 `openclaw-sidecar` 保证产品可用。正式目标是“一个用户的一个 Agent 实例一个容器，一个实例一个独立 volume”。

## 目录结构

```text
apps/
  api/                         Fastify 后端、认证、任务、Agent 调度
  web/                         React + Vite 前端

packages/
  shared/                      前后端共享类型

templates/
  agents/
    openclaw/                  OpenClaw Agent 镜像模板

deploy/
  docker-compose.server.yml    一体机/服务器部署基线
  nginx/                       反向代理配置
  smoke-*.sh                   运行验收脚本

docs/
  Agent模板实例与存储分配设计.md
  统一Agent Runtime协议.md
  下一代平台设计/
  过去架构归档/
```

## Docker 与 Agent 分配

```text
镜像 image      公共模板，所有用户可复用
容器 container  某个 Agent 实例的运行进程
volume          某个 Agent 实例的持久化工作区
数据库          用户、模板、实例、容器、状态索引
```

OpenClaw 模板源码在：

```text
templates/agents/openclaw
```

容器内部约定：

```text
/app          镜像内程序层
/workspace    Agent 实例持久化数据层
```

## 常用命令

安装依赖：

```bash
corepack pnpm install
```

开发启动：

```bash
corepack pnpm dev
```

构建：

```bash
corepack pnpm build
```

测试：

```bash
corepack pnpm test
```

一体机部署：

```bash
docker compose --env-file deploy/.env.server -f deploy/docker-compose.server.yml up -d --build
```

Sidecar 流式验收：

```bash
bash deploy/smoke-runtime-sidecar-stream.sh
```

## 当前重要文档

```text
docs/Agent模板实例与存储分配设计.md
docs/统一Agent Runtime协议.md
docs/基础设施与协作开发交接.md
docs/开发任务优先级清单.md
```

新开发优先遵守这些文档。`docs/过去架构归档/` 只作为历史参考。
