# 玄知文档入口

更新时间：2026-07-07

当前主线是“统一后端 + 每个 Agent 独立 Docker 容器 + Agent Sidecar + 能力中心”。OpenClaw 是第一个 Agent 模板，不再是后端架构中心。

## 阅读顺序

1. `00-总览/README.md`：先看当前架构边界、模块索引和哪些文档不能作为当前依据。
2. `01-架构与运行时/README.md`：看 Agent 容器、Sidecar、Runtime 协议和会话映射。
3. `02-能力中心/README.md`：看技能、工具、插件、能力中心和执行器路线。
4. `03-部署运维/README.md`：看当前 Docker 验收、启动检查和运维命令。
5. `04-数据协作/README.md`：看数据库、持久化和协作规则。
6. `05-产品路线/README.md`：看近期产品与工程路线。
7. `90-历史参考/README.md`：只在需要追溯历史设计时阅读。

## 当前运行基线

```text
Windows/browser
  -> http://<server-lan-ip>:8080
  -> nginx
  -> web / api
  -> AgentOrchestrator
  -> 专属 Agent 容器 sidecar :8787
  -> container internal OpenClaw Gateway :18789
  -> host model API :8000/v1
```

正式运行形态是一 Agent 一容器、一 Agent 一 workspace volume：

```text
用户 A 的 Agent -> xuanzhi-agent-agent_<id_a> -> volume_a:/workspace
用户 B 的 Agent -> xuanzhi-agent-agent_<id_b> -> volume_b:/workspace
```

Compose 默认不启动共享 `openclaw-sidecar`。共享 sidecar 只允许通过 `dev-sidecar` profile 手动启动，用于开发和 sidecar 协议 smoke test，不作为正式运行基线。

## 当前最重要文档

```text
00-总览/README.md
01-架构与运行时/统一Agent Runtime协议.md
01-架构与运行时/通用多Agent容器平台设计.md
02-能力中心/能力中心与工具插件运行路线图.md
02-能力中心/能力中心与能力开发指南.md
03-部署运维/README.md
04-数据协作/数据库迁移与持久化方案.md
```

## 归档原则

`90-历史参考/` 里的内容可能仍有设计价值，但不代表当前实现。凡是提到共享 `openclaw-sidecar` 作为默认基线、旧 OpenClaw 直连、旧用户 workspace 方案、旧前端同步方案的文档，都只能作为历史参考。
