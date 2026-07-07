# 架构与运行时

用途：记录当前 Agent 容器平台、Sidecar 协议、会话映射和多 Agent 容器边界。

## 阅读优先级

1. `统一Agent Runtime协议.md`：所有 Agent 模板必须遵守的 sidecar HTTP/NDJSON 协议。
2. `通用多Agent容器平台设计.md`：一 Agent 一容器、一 workspace volume 的平台设计。
3. `Agent容器会话映射与前端展示.md`：容器内会话如何投影到平台任务和前端展示。
4. `远端Agent容器拉取与通用配置方案.md`：远端镜像、容器拉取和通用配置思路。

## 当前原则

- 镜像可以共享，容器和 workspace volume 必须按 Agent 隔离。
- 平台 API 只访问 sidecar，不直接访问 Runtime 私有端口。
- OpenClaw 是一个 Runtime 模板，不是平台架构本身。
- 旧容器升级必须保留 workspace volume。
