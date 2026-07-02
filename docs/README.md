# 玄知文档入口

更新时间：2026-07-02

当前主线是“统一后端 + Agent Sidecar + Docker 模板”的新线。OpenClaw 是第一个 Agent 模板，不再是后端架构中心。

## 优先阅读

```text
Agent模板实例与存储分配设计.md
统一Agent Runtime协议.md
数据库迁移与持久化方案.md
基础设施与协作开发交接.md
开发任务优先级清单.md
双线开发与前端同步规则.md
Monorepo与端侧架构说明.md
下一代平台设计/00-设计总览.md
下一代平台设计/01-模块划分与连接方式.md
下一代平台设计/03-Docker容器与镜像设计.md
下一代平台设计/05-数据记录与备份恢复.md
下一代平台设计/06-实施路线.md
下一代平台设计/07-单主机与多主机部署方案.md
```

## 当前运行基线

```text
Windows/browser
  -> http://<server-lan-ip>:8080
  -> nginx
  -> web / api
  -> AgentOrchestrator
  -> openclaw-sidecar :8787
  -> container internal OpenClaw Gateway :18789
  -> host model API :8000/v1
```

当前 Compose 基线使用共享 `openclaw-sidecar` 保证产品可用。最终目标是注册后为用户 Agent 创建独立容器和独立 volume。

## 当前模板位置

```text
templates/agents/openclaw
```

新增 Agent 模板也放到：

```text
templates/agents/<agent-name>
```

## 验收入口

```text
deploy/smoke-runtime-sidecar-stream.sh
```

任何 Agent 镜像模板进入主线前，都必须能通过统一 Runtime 协议中的 `/health`、`/agent/status`、`/agent/chat/stream` 验收。

## 归档说明

`过去架构归档/` 只作为历史参考，不作为当前开发依据。里面提到的旧路径、旧 OpenClaw 直连方案、旧用户 workspace 方案，不应直接照搬到新线。
