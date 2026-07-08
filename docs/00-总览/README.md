# 总览

用途：作为当前文档的第一入口，说明现在能作为开发依据的结构。

## 当前架构判断

当前主线是：

```text
平台 API
  -> 每个 Agent 的专属 Docker 容器
  -> 容器内专属 sidecar :8787
  -> 容器内具体 Runtime
```

平台只负责编排、鉴权、持久化索引和前端 API。Agent 的运行状态、技能、模型配置和会话工作区都落在该 Agent 自己的容器和 `/workspace` volume 中。

能力中心是 Agent 的系统能力，用来发现、安装、注册和调用技能、工具、插件。工具和插件必须区分“已注册 manifest”和“真实可执行 executor”。

## 当前模块

```text
01-架构与运行时  Agent 容器、sidecar、Runtime 协议、会话映射
02-能力中心      技能、工具、插件、manifest、执行器路线
03-部署运维      当前 Docker 验收、启动、健康检查
04-数据协作      数据库、持久化、协作约定
05-产品路线      产品方向、阶段计划、组会材料
90-历史参考      旧方案、草案、已过期但仍有参考价值的文档
```

## 当前依赖

优先以这些文档为准：

- `../01-架构与运行时/统一Agent Runtime协议.md`
- `../01-架构与运行时/通用多Agent容器平台设计.md`
- `../02-能力中心/能力中心与工具插件运行路线图.md`
- `../02-能力中心/能力中心与能力开发指南.md`
- `../03-部署运维/README.md`
- `../03-部署运维/开发端口与启动方式.md`

## 当前不可变边界

- 一个 Agent 对应一个专属容器。
- 一个 Agent 对应一个专属 sidecar。
- 一个 Agent 对应一个专属 workspace volume。
- 镜像可以复用，运行态不能复用。
- 平台 API 通过 Docker 内网访问该 Agent 容器内的 sidecar。
- `XUANZHI_AGENT_SIDECAR_URL` 只允许作为兼容兜底，不是当前主链路。

## 不再作为当前依据

以下说法已经过期：

- 共享 `openclaw-sidecar` 是默认运行基线。
- 共享 `openclaw-sidecar` 是开发或 smoke test 基线。
- `dev-sidecar` profile 是当前架构入口。
- 新用户长期共用一个 OpenClaw workspace。
- 浏览器主链路直接依赖宿主机 OpenClaw Gateway。
- 工具/插件只需要 manifest 占位，不需要 schema、权限和执行器。

出现这些说法的文档应放在 `90-历史参考/`，只用于追溯背景。
