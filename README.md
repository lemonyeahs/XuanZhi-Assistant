# 玄知助理

玄知助理当前主线是一个多用户、多 Agent 的容器化工作台。目标不是只接入 OpenClaw，而是建立统一平台后端，让 OpenClaw、OpenCode、专业领域 Agent 等都能通过同一套 sidecar Runtime 协议接入。

## 当前链路

```text
用户浏览器
  -> nginx :8080
  -> web 前端
  -> api 统一后端
  -> AgentOrchestrator
  -> 每个 Agent 的专属 Docker 容器
  -> 容器内专属 sidecar :8787
  -> 具体 Runtime：OpenClaw / 后续其它 Agent
  -> 模型服务：OpenAI-compatible / vLLM
```

当前规则：

```text
one Agent = one Docker container = one sidecar = one workspace volume
```

不存在当前可用的共享 sidecar 运行线。`openclaw-sidecar` 和 `dev-sidecar` 只属于旧线，不作为开发、部署或 smoke test 入口。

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
  docker-compose.server.yml    平台服务部署基线
  nginx/                       反向代理配置
  bin/                         部署、日志、smoke、数据库脚本

docs/
  README.md                    当前文档入口
  00-总览/                     当前架构边界
  01-架构与运行时/             Agent 容器、sidecar、Runtime 协议
  02-能力中心/                 技能、工具、插件和执行器路线
  03-部署运维/                 Docker、端口、部署运维
  04-数据协作/                 数据库、持久化、协作规则
  90-历史参考/                 旧方案归档，只用于追溯
```

## 常用命令

安装依赖：

```bash
corepack pnpm install
```

本地前端开发：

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

平台部署：

```bash
bash deploy/bin/init-env.sh
bash deploy/bin/platform-up.sh --build
bash deploy/bin/platform-status.sh
```

运行验收：

```bash
bash deploy/bin/smoke-all.sh
bash deploy/smoke-host-runtime-api.sh
```

## 当前重要文档

```text
docs/README.md
docs/00-总览/README.md
docs/01-架构与运行时/统一Agent Runtime协议.md
docs/01-架构与运行时/通用多Agent容器平台设计.md
docs/02-能力中心/能力中心与工具插件运行路线图.md
docs/03-部署运维/README.md
docs/03-部署运维/开发端口与启动方式.md
```

新开发优先遵守这些文档。`docs/90-历史参考/` 只作为历史参考。
