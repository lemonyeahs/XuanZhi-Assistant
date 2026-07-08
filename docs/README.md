# 玄知文档入口

更新时间：2026-07-08

本文档目录只描述当前主线架构：统一平台后端 + 每个 Agent 独立 Docker 容器 + 每个容器内独立 sidecar + 能力中心。OpenClaw 只是第一个 Agent 模板，不再是平台后端的中心。

## 当前唯一事实源

```text
Windows/browser
  -> http://<server-lan-ip>:8080
  -> nginx
  -> web / api
  -> AgentOrchestrator
  -> 专属 Agent 容器
  -> 容器内 sidecar :8787
  -> 容器内具体 Runtime
  -> host model API :8000/v1
```

当前运行边界必须保持：

```text
用户 A 的 Agent -> xuanzhi-agent-agent_<id_a> -> volume_a:/workspace -> sidecar_a:8787
用户 B 的 Agent -> xuanzhi-agent-agent_<id_b> -> volume_b:/workspace -> sidecar_b:8787
```

镜像可以共享；容器、sidecar、workspace volume、技能配置、模型配置和会话状态不能共享。不存在当前可用的“共享 sidecar 默认运行线”，也不再把 `openclaw-sidecar` 或 `dev-sidecar` 作为开发/部署说明的一部分。

## 阅读顺序

1. `00-总览/README.md`：先看当前架构边界、模块索引和废弃概念。
2. `01-架构与运行时/README.md`：看 Agent 容器、sidecar、Runtime 协议和会话映射。
3. `02-能力中心/README.md`：看技能、工具、插件、能力中心和执行器路线。
4. `03-部署运维/README.md`：看当前 Docker 验收、启动检查和运维命令。
5. `04-数据协作/README.md`：看数据库、持久化和协作规则。
6. `05-产品路线/README.md`：看近期产品与工程路线。
7. `90-历史参考/README.md`：只在需要追溯历史设计时阅读。

## 当前重要文档

```text
00-总览/README.md
01-架构与运行时/统一Agent Runtime协议.md
01-架构与运行时/通用多Agent容器平台设计.md
02-能力中心/能力中心与工具插件运行路线图.md
02-能力中心/能力中心与能力开发指南.md
03-部署运维/README.md
03-部署运维/开发端口与启动方式.md
04-数据协作/数据库迁移与持久化方案.md
```

## 废弃概念

以下内容只属于历史参考，不得作为当前开发或部署依据：

- 共享 `openclaw-sidecar` 作为默认、开发或 smoke test 基线。
- `dev-sidecar` profile 作为当前架构的一部分。
- 浏览器或平台 API 直接依赖宿主机 OpenClaw Gateway。
- 多用户长期共享同一个 Agent workspace。
- 把 OpenClaw 当作后端架构中心，而不是 Agent 模板。

`90-历史参考/` 中的内容可能仍有设计背景价值，但只用于追溯，不代表当前实现。
