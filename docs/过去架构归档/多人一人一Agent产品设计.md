# 多人一人一 Agent 产品设计

更新日期：2026-06-09

## 目标定位

玄知不是 OpenClaw Control UI 的替代品，而是面向小团队的一层产品化工作台：

- 一台机器或一套服务运行一个 OpenClaw Gateway。
- 多个团队成员共用这套 OpenClaw。
- 每个成员注册一个玄知账号。
- 每个账号自动拥有且只拥有一个主 OpenClaw agent。
- 用户登录后直接进入自己的 agent 工作台，不需要选择 agent。
- `main` 用户是管理员，能查看团队成员和 agent 状态，但普通成员不能看到别人的 agent、会话、任务和文件。

核心原则：**玄知负责账号、权限和体验编排；OpenClaw 负责 agent、workspace、session、工具执行和记忆。**

## 产品角色

| 角色 | 登录账号 | 权限 |
|---|---|---|
| 普通成员 | 任意注册用户名 | 只访问自己的 agent、任务、会话、文件、设置 |
| 管理员 | `main` | 访问自己的主 agent，并额外拥有团队管理视图 |
| 系统服务 | `XUANZHI_SERVICE_TOKEN` | 后端内部写入任务、事件、审批等受控资源 |

普通成员不能创建多个 agent。管理员可以查看团队绑定关系，后续可以开放代创建、禁用账号、重建 agent 等维护操作。

## 账户与 Agent 关系

一个玄知用户对应一个本地账户记录和一个 OpenClaw agent。

```text
Xuanzhi User
  id: user_xxx
  username: alice
  role: user
  passwordHash: bcrypt(...)

Xuanzhi Agent Projection
  id: agent_xxx
  userId: user_xxx
  gatewayAgentId: alice-openclaw-agent 或 OpenClaw 创建返回值
  workspace: /home/lin123/.openclaw/workspace-xuanzhi-alice
  profile: 用户首次配置表单

OpenClaw Agent
  id: gatewayAgentId
  workspace: /home/lin123/.openclaw/workspace-xuanzhi-alice
  agentDir: /home/lin123/.openclaw/agents/<gatewayAgentId>/agent
  sessions: /home/lin123/.openclaw/agents/<gatewayAgentId>/sessions/sessions.json
```

玄知本地的 `Agent` 是投影和缓存，不是最终事实来源。最终是否存在、workspace 在哪里、session 有哪些，以 OpenClaw 为准。

## 用户旅程

### 1. 注册

```text
用户填写 username / displayName / password
  -> POST /api/auth/register
  -> 后端创建 Xuanzhi User
  -> 后端创建本地 Agent 投影
  -> 返回 token + user + agent
  -> 前端进入首次配置页
```

注册阶段可以先不立刻调用 OpenClaw `agents.create`，但推荐在注册成功后立即异步准备 agent，减少用户第一次发消息时的等待。

推荐行为：

- `main` 注册或首次登录时绑定 OpenClaw `main` agent。
- 普通用户使用稳定 agent id，优先格式：`<safe-username>-openclaw-agent`。
- workspace 使用：`/home/lin123/.openclaw/workspace-xuanzhi-<safe-username>`。
- 如果 OpenClaw 已存在相同 workspace 的 agent，则复用。
- 如果不存在，则调用 `agents.create`。

### 2. 首次配置

用户首次进入时看到“配置我的助理”页面，而不是空白聊天页。

必填项：

- 助理名称
- 用户显示名
- 角色/工作领域
- 希望 agent 如何称呼自己

可选项：

- emoji/avatar
- 默认模型
- 工作偏好
- 常用工具偏好

保存后：

```text
PATCH /api/agents/:agentId/profile
  -> 更新本地 profile 投影
  -> ensureGatewayAgent()
  -> agents.update(name / emoji / model)
  -> agents.files.set(USER.md)
  -> agents.files.set(AGENTS.md)
  -> agents.files.set(IDENTITY.md / SOUL.md 如支持)
```

同步失败时不要丢失用户配置，但 UI 必须明确显示“本地已保存，OpenClaw 同步失败，可重试”。

### 3. 登录

```text
用户填写 username / password
  -> POST /api/auth/login
  -> 后端校验 bcrypt hash
  -> ensureAgent(user)
  -> 返回 token + user + agent
  -> 前端只加载 /api/agents 返回的当前用户 agent
```

登录页不出现 agent 选择器，这是用户隔离边界。agent 选择器只允许在用户自己的 agent 范围内出现；普通用户当前版本只有一个 agent，所以也不需要出现。

### 4. 聊天和任务

用户发消息：

```text
前端当前 agent + task
  -> POST /api/tasks 或 POST /api/tasks/:taskId/messages
  -> 后端从 token 解析 userId
  -> 后端只使用该 userId 的 agent
  -> ensureGatewayAgent()
  -> sessions.create({ agentId: gatewayAgentId, key: "main" })
  -> sessions.create({ agentId: gatewayAgentId, key: "task:<taskId>", parentSessionKey })
  -> chat.send({ sessionKey })
  -> SSE 推送消息、工具步骤、审批、文件
```

前端传入的 `agentId` 只能作为用户自己 agent 范围内的 UI 提示，后端必须重新校验所有权。

### 5. 管理员团队视图

`main` 登录后额外看到“团队管理”入口。

第一版只读：

- 用户列表
- 每个用户绑定的 agent
- gatewayAgentId
- workspace
- session 数量
- 最近活跃时间
- 当前状态：未初始化、就绪、运行中、同步失败、OpenClaw 缺失

第二版可操作：

- 重建某用户 agent
- 重新同步 profile
- 禁用/启用用户
- 重置密码
- 查看 OpenClaw Gateway 健康状态
- 查看并发队列和 active task

## 后端设计

### 账户存储

当前轻量方案继续使用：

```text
XUANZHI_ACCOUNT_FILE=/home/lin123/.openclaw/xuanzhi/accounts.json
```

要求：

- 只保存 bcrypt hash，不保存明文密码。
- 文件权限尽量限制在当前系统用户。
- 账号文件不提交 git。
- 测试环境不写真实文件。

后续如果团队人数、审计和恢复要求上升，再迁移 SQLite。

### Agent 准备服务

建议抽出一个明确服务：`ensureUserAgent(user)`。

职责：

1. 从玄知 store 找本地 agent 投影。
2. 没有则创建投影。
3. 调 `agents.list` 查 OpenClaw。
4. 优先按 `gatewayAgentId` 找。
5. 找不到则按 workspace 找。
6. 找到后回写 `gatewayAgentId` 和 workspace。
7. 仍找不到则 `agents.create`。
8. 同步 profile 文件。

所有调用 OpenClaw 的入口都先经过它，不允许业务路由各自拼 agent。

### 权限边界

必须保持以下规则：

- `/api/agents`：普通用户只返回自己的 agent。
- `/api/agents/:id`：普通用户只能访问自己的 agent；管理员可以读。
- `/api/tasks`：只返回当前用户任务；管理员读全量应走 `/api/admin/tasks`。
- `/api/tasks/:id/messages`：必须通过 task owner 校验。
- `/api/events`、`/api/files`、`/api/approvals`：都按 task/userId 校验。
- SSE 因 EventSource 不能带 Authorization，可以继续用 query token，但必须校验 task owner。
- 前端 payload 里的 `userId`、`gatewayAgentId`、`workspace` 一律不可信。

### 并发策略

OpenClaw 底层已按 session lane 串行执行，同一个 session 的多条消息会 steer/queue；不同 session 和不同 agent 可以进入不同执行队列。

玄知 UI 应采用以下抽象：

- 一个 task 对应一个 OpenClaw task session。
- 用户主动“新建对话”就是创建一个新的 task session。
- 同一个对话里继续发消息，走同一个 session，保持上下文。
- 多个对话可以同时运行，但 UI 要显示每个 task 的运行状态。

后端不要自己实现全局并发锁，除非需要限制本机资源。资源限制应作为可配置项：

```text
XUANZHI_MAX_RUNNING_TASKS_PER_USER=2
XUANZHI_MAX_RUNNING_TASKS_GLOBAL=8
```

超过限制时，玄知可以在本地把 task 标记为 `created` 或 `waiting`，等待 OpenClaw 空闲后再派发。

## 前端设计

### 登录页

目标：让用户感觉自己在登录“自己的助理”，而不是进入一个复杂控制台。

保留：

- 用户名
- 密码
- 登录/新用户切换
- Gateway 连接状态

优化：

- 注册成功后的文案改为“正在创建你的助理工作区”。
- 不展示任何 agent id 或 OpenClaw 专有词，除非进入调试/管理员模式。

### 首次配置页

页面标题：`配置我的玄知助理`

结构：

- 左侧：4 步配置进度
- 右侧：表单

步骤：

1. 基本身份：助理名称、emoji、称呼
2. 工作领域：角色、团队、常做任务
3. 行为偏好：回复风格、主动性、工具使用
4. 完成同步：创建/复用 OpenClaw agent、写入 profile 文件

完成后进入主工作台。

### 主工作台

普通用户只看到：

- 我的助理
- 对话/任务列表
- 文件空间
- 设置
- 登出

不显示：

- 其他成员 agent
- 全局 OpenClaw agent list
- Gateway token
- 原始 OpenClaw config

如果确实需要调试入口，应放在“设置 -> 高级”，默认隐藏。

### 任务列表

任务列表不是传统工单系统，而是 OpenClaw session 的产品化投影。

每条任务显示：

- 标题
- 所属 agent：普通用户可省略，管理员视图显示
- 状态：等待、运行、完成、失败、需审批
- 最近活跃时间
- 工具运行摘要
- 关联文件数量

支持：

- 新建对话
- 继续当前对话
- 并行开启另一个对话
- 停止运行中的任务
- 失败后重试

### 团队管理页

管理员看到：

```text
团队概览
  用户数 / Agent 数 / 运行中任务 / Gateway 健康

成员表
  用户名
  显示名
  角色
  Agent 名称
  gatewayAgentId
  workspace
  sessions
  最近活跃
  状态
  操作
```

操作优先级：

1. 刷新状态
2. 重新同步 profile
3. 重建缺失 agent
4. 重置密码
5. 禁用用户

## OpenClaw 映射

| 玄知动作 | OpenClaw 能力 |
|---|---|
| 注册用户 | 玄知本地账户 |
| 创建个人助理 | `agents.create` |
| 打开工作台 | `agents.list` + 本地 user/agent 投影 |
| 保存助理配置 | `agents.update` + `agents.files.set` |
| 新建对话 | `sessions.create` |
| 发消息 | `chat.send` |
| 显示任务历史 | `sessions.list` + JSONL fallback |
| 显示工具步骤 | `agent` / `chat` event stream |
| 文件空间 | 玄知 file service + OpenClaw workspace 文件映射 |
| 团队管理 | 玄知 account store + OpenClaw `agents.list` / `sessions.list` |

## 当前代码状态判断

已经基本具备：

- 用户名/密码注册登录。
- 注册后本地创建 agent 投影。
- 登录后自动 ensure agent。
- 普通用户 `/api/agents` 只返回自己的 agent。
- 管理员有团队管理页。
- 发消息时会 ensure Gateway agent、创建 session、调用 `chat.send`。
- 登出会清理前端状态，避免串号。

主要缺口：

- 注册后没有明确等待 Gateway agent 创建完成的 UI 状态。
- 本地 agent 投影和 OpenClaw agent 的 reconcile 逻辑散落在多个地方，应收敛到 `ensureUserAgent()`。
- 团队管理页还没有显示真实 OpenClaw agent/session 对照、bindings、最近活跃和同步失败原因。
- 没有用户禁用、重置密码、重建 agent 的管理动作。
- 并发运行状态没有可视化，用户不知道哪些对话正在跑、哪些排队。
- 账号 token 是内存 session，后端重启会要求重新登录；可接受但需在 UI 提示。
- `MemoryStore` 仍承担较多运行态和产品态，后续应继续向 OpenClaw 投影收敛。

## 实施优先级

### P0：闭环正确性

- 抽出 `ensureUserAgent(user)`。
- 注册后立即准备 OpenClaw agent，并返回 `agentProvisioningStatus`。
- `/api/auth/me` 返回当前 agent 的 OpenClaw 同步状态。
- 首次配置页保存后同步 `USER.md` / `AGENTS.md`，并显示成功/失败。
- 所有 task/message/file/approval 路由复核 owner 校验。

### P1：多人使用体验

- 登录后隐藏 agent 选择概念，改成“我的助理”。
- 任务列表支持多个对话并行状态。
- TeamAdminPage 展示 OpenClaw agent 对照、workspace、session 数、最近活跃。
- 管理员支持重建 agent 和重新同步 profile。

### P2：运维与扩展

- 增加并发/队列状态面板。
- 增加每用户运行任务上限。
- 增加账号禁用、重置密码。
- 增加 OpenClaw Gateway 离线时的恢复向导。
- 后续按需迁移账号存储到 SQLite。

## 判断标准

这个设计完成后，应满足以下验收标准：

1. Alice 注册后自动拥有 Alice 的 agent。
2. Bob 注册后自动拥有 Bob 的 agent。
3. Alice 登录后看不到 Bob 的任务、文件、agent 和 session。
4. Bob 登录后看不到 Alice 的任务、文件、agent 和 session。
5. `main` 能看到 Alice/Bob 与各自 agent 的绑定状态。
6. Alice 和 Bob 可以同时发起任务，后端分别派发到各自 OpenClaw agent。
7. Alice 同时开启两个对话时，两个 task 使用不同 OpenClaw session。
8. Alice 在同一个对话里连续发消息时，复用同一个 session，由 OpenClaw queue/steer 处理。
9. OpenClaw agent 被删除后，用户登录或发消息时能自动重建或提示管理员修复。
10. 后端重启后，用户重新登录仍能根据账号和 workspace 找回自己的 OpenClaw agent。
