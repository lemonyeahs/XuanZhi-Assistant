# 玄知助手通用多 Agent 容器平台设计

> 更新时间：2026-06-29
> 目标：记录管理员/用户双角色、多 Agent 容器托管、容器隔离、本地模型/API 模型接入，以及当前项目保留与改造范围。

---

## 1. 我们要做成什么

玄知助手下一阶段要从“接入某一个 Agent 的 Web 应用”升级为“通用多 Agent 容器托管平台”。

核心形态：

```
管理员
  管用户、看资源、看 Agent 类型、看运行状态、看用量

普通用户
  拥有自己的 Agent 容器
  只操作自己容器里的 Agent、文件、记忆、扩展和模型配置
  默认不能访问宿主机，也不能访问其他用户容器

平台
  只做控制面、权限、模板、调度、状态、审计和转发
  不把某个 Agent Runtime 当成系统中心
```

OpenClaw、Hermes、OpenCode、自研 Agent 都是“可部署模板”。真正的核心是容器实例、Sidecar 标准协议、资源隔离和角色权限。

---

## 2. 角色设计

### 2.1 管理员

管理员看到的是整个平台的控制面，不直接进入用户容器内部改文件。

管理员需要的能力：

| 能力 | 说明 |
| --- | --- |
| 用户总览 | 用户数量、角色、注册时间、最后活跃时间 |
| Agent 总览 | 已部署 Agent 数量、模板类型、版本、所属用户 |
| 运行状态 | running/stopped/starting/error/upgrading，容器 ID，最近健康检查 |
| 使用量 | 消息数、token 用量、模型调用量、容器运行时长、磁盘占用 |
| 资源监控 | CPU、内存、GPU 模式、Volume 用量、镜像占用 |
| 模板管理 | 上架/下架 Agent 模板，设置资源限制和模型能力 |
| 模型管理 | 配置本地模型服务、团队级 API Provider、默认模型策略 |
| 故障处理 | 启停容器、重启异常 Agent、查看事件和有限日志 |
| 安全审计 | 登录、部署、密钥更新、Webhook、扩展安装、容器异常 |

管理员不应该默认拥有：

- 读取用户容器内所有文件内容的能力。
- 查看用户密钥明文的能力。
- 直接绕过模板限制启动任意特权容器的能力。

如确实需要运维排查用户内容，应该走“用户授权/管理员审计”流程。

### 2.2 普通用户

用户看到的是自己的执行空间。

用户需要的能力：

| 能力 | 说明 |
| --- | --- |
| 选择 Agent | 从管理员开放的模板商店选择 Agent |
| 部署/停止/重启 | 管理自己的 Agent 容器生命周期 |
| 聊天交互 | 与自己容器里的 Agent 对话 |
| 文件空间 | 上传文件、让 Agent 使用文件、查看 Agent 生成文件 |
| 扩展安装 | 安装管理员允许的扩展到自己的 Agent |
| 模型配置 | 选择本地模型或 API 模型，配置自己的 API Key |
| 会话历史 | 查看自己 Agent 的历史会话 |
| 用量查看 | 查看自己的 token、模型调用、容器运行时长、磁盘占用 |

用户不能：

- 进入其他用户容器。
- 访问宿主机文件系统。
- 自己上传任意 Docker 镜像。
- 修改容器网络、挂载宿主目录、开启 privileged。
- 查看其他用户的消息、文件、密钥、事件。

---

## 3. 容器隔离设计

### 3.1 隔离单位

推荐第一版使用“每个用户的每个 Agent 实例一个容器”。

```
user_a
  agent_a1 -> container_a1 -> volume_a1
  agent_a2 -> container_a2 -> volume_a2

user_b
  agent_b1 -> container_b1 -> volume_b1
```

好处：

- 一个 Agent 崩溃不影响用户的其他 Agent。
- 模板升级和销毁更清晰。
- Volume 权限边界更自然。
- 后续可以支持一个用户多个不同 Agent。

### 3.2 容器内资源

用户主要操作容器内资源：

```
/workspace
  files/          用户和 Agent 的工作文件
  sessions/       会话历史
  memory/         Agent 记忆
  extensions/     已安装扩展
  models/         可选本地轻量模型或配置
  config/         非敏感配置
```

平台通过 Sidecar 提供受控 API，不直接暴露 Docker exec 给用户。

### 3.3 与外界隔离

默认隔离策略：

- Agent 容器只加入 `xuanzhi-agent-net` 内网。
- 外部用户不能直接访问 Agent 容器端口。
- Agent 访问公网默认按模板策略控制。
- 用户上传文件先进入自己的平台文件空间或容器工作区。
- 容器不能挂载宿主机任意目录。
- 容器不能访问 Docker socket。

模板可以声明网络策略：

| 网络模式 | 说明 |
| --- | --- |
| `none` | 完全不访问外网，只能访问平台 API |
| `limited` | 只允许访问模型 API、包源、指定域名 |
| `open` | 允许公网访问，需管理员审核 |

第一版可以先做到逻辑控制和模板审核；更强的 egress 控制后续用防火墙、代理或网络策略实现。

---

## 4. 模型接入设计

用户可以选择两类模型来源：本地部署模型、外部 API 模型。

### 4.1 本地模型

本地模型运行在 DGX Spark 类小主机上，适合隐私、本地推理、教学演示和低延迟场景。

推荐方式：

```
model-server 容器
  提供 OpenAI-compatible API 或 runtime-specific API

agent 容器
  通过内网访问 model-server
```

不要让每个 Agent 容器都启动一份大模型。这样会浪费统一内存和 GPU。

本地模型设计要点：

- 模型服务独立成共享服务，由管理员管理。
- Agent 模板只配置模型 endpoint。
- 重型模型任务要排队。
- GPU 使用模式分为 `none/shared/exclusive`。
- 管理员能看到本地模型服务状态、队列和显存/统一内存压力。

### 4.2 API 模型

API 模型适合快速接入、降低本地资源压力。

支持两种密钥模式：

| 模式 | 说明 |
| --- | --- |
| 团队级 API Key | 管理员配置，用户选择模型但看不到密钥 |
| 用户自带 API Key | 用户为自己的 Agent 配置，密钥只绑定自己的实例 |

密钥要求：

- 后端只保存加密密文。
- 不在 `user_agents.config` 中存明文。
- 不在日志和事件中输出明文。
- 注入容器时尽量使用 secret 文件；MVP 可用环境变量，但要记录风险。

### 4.3 模型选择界面

用户部署或配置 Agent 时应看到：

- 模板支持哪些模型来源。
- 本地模型是否可用。
- API 模型是否需要用户提供 Key。
- 预计资源占用和费用提示。

管理员界面应看到：

- 本地模型服务运行状态。
- API Provider 配置状态。
- 各模型调用量和 token 量。
- 每个 Agent 当前使用的模型来源。

---

## 5. 管理员后台设计

### 5.1 首页指标

管理员首页建议展示：

| 指标 | 说明 |
| --- | --- |
| 用户数 | 总数、今日活跃、本周活跃 |
| Agent 实例数 | 总数、运行中、停止、异常 |
| Agent 类型分布 | OpenClaw/Hermes/OpenCode/自研 |
| 容器资源 | CPU、内存、GPU、本地模型队列 |
| 磁盘占用 | 总 Volume、平台文件空间、镜像缓存 |
| 使用量 | 今日消息数、token、API 调用、本地模型调用 |
| 异常 | 最近 OOM、启动失败、健康检查失败 |

### 5.2 Agent 管理页

表格字段：

- Agent 名称。
- 所属用户。
- 模板类型和版本。
- 模型来源：local/API。
- 状态。
- 容器名/容器 ID。
- CPU/内存/GPU 模式。
- Volume 用量。
- 最后活跃时间。
- 操作：启动、停止、重启、升级、查看事件。

### 5.3 用户管理页

表格字段：

- 用户名。
- 角色。
- Agent 数量。
- 运行中 Agent 数。
- 本月 token。
- 本月 API 调用。
- 磁盘占用。
- 最后登录。
- 状态：正常/禁用。

### 5.4 模板商店管理

管理员可以：

- 新增模板。
- 配置镜像、版本、架构、Sidecar 协议版本。
- 配置资源限制。
- 配置模型支持范围。
- 配置是否允许外网访问。
- 上架/下架。

模板必须声明：

```json
{
  "id": "opencode-standard",
  "runtimeType": "opencode",
  "version": "1.0.0",
  "image": "xuanzhi/agent-opencode:1.0.0",
  "architectures": ["linux/arm64"],
  "sidecarProtocolVersion": 1,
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
    "defaultProvider": "team-default"
  }
}
```

---

## 6. 用户工作台设计

用户首页不应该是管理后台，而是自己的 Agent 工作台。

### 6.1 用户主要页面

| 页面 | 说明 |
| --- | --- |
| 我的 Agent | 查看自己的 Agent 实例、状态、模型来源、资源占用 |
| Agent 商店 | 选择管理员开放的模板 |
| 聊天 | 与当前 Agent 对话 |
| 文件 | 管理自己的文件和 Agent 生成文件 |
| 模型设置 | 切换本地模型/API 模型，配置 API Key |
| 扩展 | 安装允许的扩展 |
| 用量 | 查看自己的 token、容器时长、磁盘 |

### 6.2 用户与容器的关系

用户感知的是“我的 Agent”，不是 Docker 容器细节。

但用户可以看到必要状态：

- 正在启动。
- 运行中。
- 空闲已停止。
- 异常。
- 正在升级。
- 模型服务不可用。

### 6.3 文件和资源使用

用户可以使用容器内所有允许资源：

- 读写 `/workspace`。
- 使用已安装工具。
- 使用已授权扩展。
- 使用已配置模型。
- 使用容器内记忆和会话历史。

用户不直接获得：

- 宿主机 shell。
- Docker socket。
- 其他用户 Volume。
- 平台数据库。

---

## 7. 当前项目可以保留什么

### 7.1 前端可保留

| 模块 | 位置 | 保留方式 |
| --- | --- | --- |
| 主工作台布局 | `apps/web/src/components/assistant/AssistantShell.tsx` | 保留整体交互框架，改成“我的 Agent/管理后台”双入口 |
| 侧边栏 | `Sidebar.tsx` | 保留，但 Agent 列表改为通用实例列表 |
| 聊天面板 | `components/chat/*` | 保留，消息事件改成通用 RuntimeEvent |
| 文件空间 UI | `components/files/*` | 保留，增加“平台文件/容器文件”来源区分 |
| SSE 客户端 | `services/streamClient.ts` | 保留思路，后续改成 session/agent 级订阅 |
| 登录态 | `authStore`、`authApi` | 保留，后端改持久化 |
| 管理页雏形 | `TeamAdminPage.tsx` | 保留为管理员后台入口，全面重做指标和表格 |

### 7.2 后端可保留

| 模块 | 位置 | 保留方式 |
| --- | --- | --- |
| Fastify 应用结构 | `apps/api/src/app.ts` | 保留 |
| 路由注册方式 | `registerRoutes.ts` | 保留，新增 runtime/template/admin 路由 |
| 鉴权 Guard | `adminGuard.ts`、`taskGuards.ts` | 保留并扩展成 agent ownership guard |
| SSE Hub | `realtime/streamHub.ts` | 保留，扩展事件类型 |
| AuthService 逻辑 | `authService.ts` | 保留接口，底层改 PostgreSQL |
| AgentService 概念 | `agentService.ts` | 保留名称，语义改成 UserAgentInstance 服务 |
| FileAssetService 能力 | `fileAssetService.ts` | 保留上传/预览/分享，但调整存储边界 |
| protocol.ts | `packages/shared/src/protocol.ts` | 保留为共享类型入口，新增通用类型 |

### 7.3 测试可保留

现有 API 测试和 session/file 测试可以作为迁移回归基线。需要逐步从 OpenClaw mock 改成 Sidecar mock。

---

## 8. 当前项目需要更改什么

### 8.1 必须重构

| 当前问题 | 影响 | 改法 |
| --- | --- | --- |
| 注册/登录自动创建 OpenClaw Agent | 强绑定单一 Runtime | 改为可选默认模板，或用户首次进入选择模板 |
| `Agent` 类型包含 `gatewayAgentId` | 类型模型不通用 | 改成 `runtimeType/containerId/sidecarUrl/templateId` |
| `messageService` 直接调用 OpenClaw | 无法接入多 Agent | 改成 `AgentOrchestrator.sendMessage()` |
| `agentRunner.ts` 太大且专属 | 难以复用和测试 | 拆成 orchestrator、sidecar client、event projector |
| `sessionService` 读取 OpenClaw 磁盘 | 历史格式不通用 | 改用 `/agent/history` |
| `taskService` 回扫 OpenClaw session | 任务和 runtime session 混乱 | 引入 `runtime_sessions` 表 |
| `gatewayRoutes` 暴露 OpenClaw 管理 | 管理中心不通用 | 改成 runtime/container/model 管理 |
| `TeamAdminPage` 展示 OpenClaw workspace | 管理视角太窄 | 改成用户、Agent 类型、运行状态、用量、资源 |
| MemoryStore | 重启丢数据 | PostgreSQL + Repository 接口 |

### 8.2 需要新增

| 新模块 | 作用 |
| --- | --- |
| AgentTemplateRepository | 模板商店 |
| UserAgentRepository | 用户 Agent 实例 |
| RuntimeSessionRepository | 会话元数据 |
| MessageRepository | 消息状态机和索引 |
| UsageRepository | token、模型调用、容器时长 |
| SecretManager | API Key 加密管理 |
| DockerManager | 容器生命周期 |
| SidecarClient | 标准 Sidecar HTTP/SSE 客户端 |
| AgentOrchestrator | 部署、启动、消息、冷启动队列 |
| ModelProviderService | 本地模型/API 模型统一管理 |
| AdminMetricsService | 管理员指标聚合 |
| AgentOwnershipGuard | 确保用户只能操作自己的 Agent |

### 8.3 需要废弃或降级

| 模块 | 处理 |
| --- | --- |
| `/api/gateway/*` | 降级为 OpenClaw 兼容调试接口，后续移除 |
| `/api/openclaw/tasks/start` | 改为通用 runtime session API |
| `/api/agents/:id/openclaw-profile` | 改为模板特定调试页，管理员可见 |
| `OpenClaw 团队管理` 文案 | 改为 `团队管理` 或 `平台管理` |
| `OpenClaw workspace` 文案 | 改为 `Agent 工作区` |

---

## 9. 权限边界

### 9.1 API 权限规则

| API 类型 | 管理员 | 用户 |
| --- | --- | --- |
| 用户列表 | 可读 | 不可读 |
| 所有 Agent 列表 | 可读 | 只能读自己的 |
| 部署模板 | 可管理模板 | 只能部署已开放模板 |
| Agent 启停 | 可操作所有或仅故障处理 | 只能操作自己的 |
| 消息发送 | 不应代发用户消息 | 只能发给自己的 Agent |
| 文件读取 | 默认不能读用户容器内容 | 只能读自己的 |
| 密钥查看 | 不能看明文 | 不能看已保存明文 |
| 用量统计 | 可看全局和用户汇总 | 只能看自己的 |

### 9.2 容器权限规则

容器必须满足：

- 非 privileged。
- 不挂载 Docker socket。
- 不挂载宿主机任意目录。
- 默认只挂载自己的 Volume。
- 以非 root 用户运行优先。
- 设置 CPU、内存、pids 限制。
- 网络默认只在内网。

---

## 10. 数据表草案

最少需要这些表：

| 表 | 作用 |
| --- | --- |
| `users` | 用户和角色 |
| `auth_sessions` | 登录会话 |
| `agent_templates` | 模板商店 |
| `user_agents` | 用户 Agent 实例 |
| `runtime_sessions` | Agent 会话 |
| `messages` | 消息索引和状态 |
| `agent_events` | 生命周期和运行事件 |
| `secrets` | 加密密钥 |
| `model_providers` | 本地/API 模型提供方 |
| `usage_records` | token、调用、容器时长 |
| `file_assets` | 平台文件空间索引 |
| `agent_file_refs` | 容器文件引用 |

---

## 11. 推荐实施顺序

### 第一步：保留现有体验，抽象通用类型

- 新增 `AgentTemplate`、`UserAgentInstance`、`RuntimeSession` 类型。
- 旧 `Agent` 先兼容映射。
- 前端文案从 OpenClaw 改成通用 Agent。

### 第二步：把 OpenClaw 调用收口

- 新建 `AgentOrchestrator`。
- `messageService` 不再直接 import `openclawClient`。
- OpenClaw 作为 `LegacyOpenClawAdapter`。

### 第三步：上数据库

- Repository 接口。
- PostgreSQL + Drizzle。
- 用户、Agent、消息、事件、用量先持久化。

### 第四步：模板商店和用户 Agent 实例

- 管理员维护模板。
- 用户选择模板部署。
- 前端出现“我的 Agent”和“Agent 商店”。

### 第五步：Docker 容器化执行

- DockerManager。
- SidecarClient。
- OpenClaw 容器模板。
- 冷启动队列。

### 第六步：管理员后台成型

- 用户数量。
- Agent 种类分布。
- 运行状态。
- 使用量。
- 资源占用。
- 异常事件。

### 第七步：模型管理

- 本地 model-server。
- API Provider。
- 团队 Key 和用户 Key。
- GPU 共享/排队策略。

---

## 12. 需要进一步讨论的决策

1. 用户注册后是否自动分配默认 Agent，还是必须先进入商店选择？
2. 管理员是否可以进入用户容器排障？如果可以，是否需要用户授权和审计记录？
3. 平台是否允许保存消息明文？还是默认只保存元数据？
4. 用户文件默认放平台文件空间，还是直接放自己的容器 Volume？
5. 本地模型服务使用哪个方案：Ollama、vLLM、llama.cpp、NVIDIA NIM，还是兼容多种？
6. API Key 是管理员统一配置为主，还是用户自带为主？
7. 一个用户默认允许部署几个 Agent？
8. Agent 容器是否允许访问公网？哪些模板允许？
9. 扩展市场第一版是否只允许管理员上传？
10. DGX Spark 类小主机之外，未来是否需要支持普通 x86 服务器？

---

## 13. 当前明确结论

- 系统要做通用多 Agent 容器平台，不围绕 OpenClaw 设计。
- 管理员负责控制面和资源观测，用户负责自己的执行空间。
- 用户 Agent 必须容器隔离，默认只能访问自己的 Volume。
- 本地模型和 API 模型都要支持，但本地 GPU 模型需要共享/排队策略。
- 当前 Web、SSE、认证、文件空间、管理页雏形可以保留。
- 后端 OpenClaw 单例、Gateway 路由、OpenClaw 磁盘读取、`gatewayAgentId` 类型必须逐步替换。
- 第一版目标应小而稳：单节点、少量活跃容器、一个 OpenClaw 容器模板、再接第二种非 OpenClaw Agent 验证通用性。
