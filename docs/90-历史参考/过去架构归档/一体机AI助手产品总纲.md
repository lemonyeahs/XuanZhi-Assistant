# 一体机 AI 助手产品总纲

更新时间：2026-06-09

## 1. 总目标

玄知一体机 AI 助手的目标不是简单套一层 OpenClaw WebUI，而是把 OpenClaw 的 agent、workspace、session、工具执行能力产品化，做成一套适合小团队、家庭办公、门店、工作室和私有化场景使用的本地 AI 助手设备。

核心形态：

- 一台一体机运行一个 OpenClaw Gateway。
- 多个用户共同使用这台一体机。
- 每个用户注册一个玄知账号。
- 每个用户绑定且默认只拥有一个 OpenClaw agent。
- 用户登录后直接进入自己的 AI 助手，不需要理解 OpenClaw agent、session、workspace 等底层概念。
- 管理员账号 `main` 负责设备、成员、agent、运行状态和故障恢复。

一句话定位：

> 玄知负责账号、权限、体验、任务编排和跨端访问；OpenClaw 负责 agent 执行、workspace、session、工具、技能和模型能力。

## 2. 当前实际部署状态

当前一体机/开发机环境已经具备基本三层结构：

```text
手机 / 浏览器 / PC 客户端
  -> 玄知 WebUI
  -> 玄知 Fastify API
  -> OpenClaw Gateway
  -> OpenClaw agents / sessions / tools / workspace
```

当前读取到的 OpenClaw 运行状态：

- OpenClaw 位于 WSL Ubuntu：`/home/lin123/.openclaw`
- Windows 侧路径：`\\wsl.localhost\Ubuntu\home\lin123\.openclaw`
- OpenClaw runtime version：`2026.6.1`
- Gateway mode：`local`
- Gateway URL：`ws://127.0.0.1:18789`
- Gateway systemd user service：`openclaw-gateway.service`
- Gateway 监听：`127.0.0.1:18789` 和 `[::1]:18789`
- 当前 Gateway 已存在多个 agent，包括 `main`、`forestine`、`XIAOCHUAN`、`a`、`alice`
- 当前 agent bindings 均为 `0`，说明 OpenClaw 具备多 agent，但还没有通过外部 channel/peer 做正式用户绑定
- OpenClaw session scope 为 `per-channel-peer`，具备按会话/用户维度拆分上下文的基础

这说明底层不是只能跑一个人一个任务。它已经具备多 agent、多 session 的基础，玄知需要补齐的是账号映射、权限隔离、任务状态、并发策略和跨端体验。

## 3. 当前端口总表

| 端口 | 服务 | 当前用途 | 访问范围建议 |
|---:|---|---|---|
| `18789` | OpenClaw Gateway | WebSocket RPC、OpenClaw Control UI、agent/session/tools 管理 | 默认仅本机或内网受控访问，不直接暴露给普通用户 |
| `3000` | 玄知 Fastify API | 账号、agent 投影、任务、文件、SSE、OpenClaw 代理接口 | 生产环境由反向代理统一入口转发 |
| `5173` | Vite Web Dev | 玄知 WebUI 开发服务，默认 Vite dev 端口 | 仅开发环境 |
| `4173` | Vite Preview | 玄知 WebUI 构建预览，Vite 默认 preview 端口 | 仅预览/测试 |
| `80/443` | 产品统一入口 | 建议生产入口，承载 Web、PWA、移动访问、PC 客户端远程壳 | 面向用户开放，优先 HTTPS |

当前代码依据：

- `apps/api/src/main.ts`：API 默认 `PORT=3000`，`HOST=127.0.0.1`
- `apps/api/.env.example`：`OPENCLAW_WS_URL=ws://127.0.0.1:18789`
- `apps/web/package.json`：`vite --host 127.0.0.1`
- `apps/web/vite.config.ts`：开发环境 `/api` 代理到 `http://127.0.0.1:3000`

生产建议：

```text
https://device.local/
  /            -> 玄知 WebUI 静态资源
  /api/*       -> 玄知 API :3000
  /app/*       -> 后续桌面/移动壳可复用的 Web App

127.0.0.1:18789
  -> 只允许玄知 API 或管理员维护工具访问
```

普通用户不要直接访问 OpenClaw `18789`。这会绕过玄知账号体系和权限控制。

## 4. 当前代码模块边界

当前项目是 monorepo 结构：

```text
apps/api
  Fastify 后端
  负责 auth、agents、tasks、messages、files、sessions、skills、gateway proxy

apps/web
  React + Vite 前端
  负责登录、任务工作台、文件、团队管理、OpenClaw 状态展示

packages/shared
  前后端共享类型、协议、领域模型

docs
  产品设计、移动端、PC 端、一人一 Agent 设计和本总纲
```

后端启动时会：

1. 读取 `.env`。
2. 配置 OpenClaw WebSocket 客户端。
3. 以 operator 身份连接 OpenClaw Gateway。
4. 注册所有 `/api/*` 路由。
5. 监听 `127.0.0.1:3000`。

OpenClaw 客户端协议：

- WebSocket URL：`OPENCLAW_WS_URL`
- 请求帧：`{ type: "req", id, method, params }`
- 响应帧：`{ type: "res", id, ok, payload, error }`
- 事件帧：`{ type: "event", event, payload, seq }`
- 连接后定期 `health`
- 15 秒 WebSocket ping
- 健康检查间隔 30 秒
- 连续 3 次健康失败后重连

## 5. 当前 API 方法总览

### 5.1 账号与身份

| 方法 | 路径 | 用途 |
|---|---|---|
| `POST` | `/api/auth/register` | 注册用户，并创建/绑定本地 agent 投影 |
| `POST` | `/api/auth/login` | 登录，返回 token、user、agent |
| `GET` | `/api/auth/me` | 获取当前登录用户和会话状态 |
| `POST` | `/api/auth/logout` | 退出登录 |

设计要求：

- 普通用户登录后只获得自己的 agent。
- `main` 是管理员，可以进入团队管理视图。
- 后端不能信任前端传入的 `userId`、`agentId`、`gatewayAgentId`。

### 5.2 Agent

| 方法 | 路径 | 用途 |
|---|---|---|
| `POST` | `/api/agents` | 创建本地 agent 投影 |
| `GET` | `/api/agents` | 获取当前用户可见 agent 列表 |
| `GET` | `/api/agents/:agentId` | 获取 agent 详情 |
| `PATCH` | `/api/agents/:agentId/status` | 更新 agent 状态 |
| `PATCH` | `/api/agents/:agentId/profile` | 更新助手 profile |
| `POST` | `/api/agents/:agentId/sync-profile` | 同步 profile 到 OpenClaw |
| `GET` | `/api/agents/:agentId/openclaw-profile` | 读取 OpenClaw profile |
| `POST` | `/api/agents/:agentId/main-task` | 创建主任务 |
| `POST` | `/api/agents/:agentId/conversations` | 创建对话/session |

核心改造方向：

- 收敛一个统一服务：`ensureUserAgent(user)`。
- 注册、登录、发消息、同步 profile、管理修复都必须走它。
- 本地 Agent 只是 OpenClaw agent 的投影，不是最终事实来源。

### 5.3 任务、消息、事件、流

| 方法 | 路径 | 用途 |
|---|---|---|
| `POST` | `/api/tasks` | 创建任务 |
| `GET` | `/api/tasks` | 获取当前用户任务 |
| `GET` | `/api/tasks/:taskId` | 获取任务详情 |
| `PATCH` | `/api/tasks/:taskId/status` | 更新任务状态 |
| `POST` | `/api/tasks/:taskId/messages` | 向任务发送消息 |
| `GET` | `/api/tasks/:taskId/messages` | 获取任务消息 |
| `POST` | `/api/tasks/:taskId/events` | 写入任务事件 |
| `GET` | `/api/tasks/:taskId/events` | 获取任务事件 |
| `GET` | `/api/tasks/:taskId/stream` | SSE 实时推送 |
| `POST` | `/api/openclaw/tasks/start` | 启动 OpenClaw 任务执行 |

SSE 现状：

- 前端使用 `EventSource`。
- 路径是 `/api/tasks/:taskId/stream?token=<token>`。
- 因 EventSource 不能稳定携带 Authorization header，当前用 query token。

安全要求：

- SSE 必须校验 task owner。
- token 不能写入日志。
- 后续生产应使用短期 stream token，而不是长期登录 token。

### 5.4 文件、产物、审批

| 方法 | 路径 | 用途 |
|---|---|---|
| `POST` | `/api/files/upload` | 上传 multipart 文件 |
| `POST` | `/api/files/upload-binary` | 上传二进制文件 |
| `GET` | `/api/files` | 文件列表 |
| `GET` | `/api/files/:fileId` | 文件详情 |
| `PATCH` | `/api/files/:fileId` | 更新文件元信息 |
| `POST` | `/api/files/:fileId/delete` | 删除文件 |
| `POST` | `/api/files/:fileId/restore` | 恢复文件 |
| `POST` | `/api/files/:fileId/open` | 打开文件 |
| `POST` | `/api/files/:fileId/reveal` | 在文件管理器显示 |
| `GET` | `/api/files/:fileId/content` | 读取文件内容 |
| `GET` | `/api/files/:fileId/download` | 下载文件 |
| `GET` | `/api/tasks/:taskId/files` | 获取任务关联文件 |
| `GET` | `/api/tasks/:taskId/file-assets` | 获取任务文件资产 |
| `POST` | `/api/tasks/:taskId/artifacts` | 写入任务产物 |
| `GET` | `/api/tasks/:taskId/artifacts` | 获取任务产物 |
| `POST` | `/api/tasks/:taskId/approvals` | 创建审批 |
| `GET` | `/api/tasks/:taskId/approvals` | 获取审批 |
| `POST` | `/api/approvals/:approvalId/approve` | 批准 |
| `POST` | `/api/approvals/:approvalId/reject` | 拒绝 |

产品要求：

- 文件必须按用户、agent、task 三层隔离。
- 普通用户不能通过 fileId 枚举访问别人的文件。
- 文件分享链接必须可撤销、可过期、可审计。

### 5.5 Session、技能、Gateway、管理员

| 方法 | 路径 | 用途 |
|---|---|---|
| `GET` | `/api/sessions` | 获取 session 列表 |
| `GET` | `/api/sessions/:sessionId` | 获取 session 详情 |
| `GET` | `/api/sessions/:sessionId/messages` | 获取 session 消息 |
| `GET` | `/api/skills/catalog` | 技能目录 |
| `GET` | `/api/skills/catalog/:slug` | 技能详情 |
| `GET` | `/api/agents/:agentId/skills` | agent 技能状态 |
| `POST` | `/api/agents/:agentId/skills/install` | 安装技能 |
| `PATCH` | `/api/agents/:agentId/skills/:skillKey` | 更新技能 |
| `GET` | `/api/gateway/status` | 玄知侧连接状态 |
| `GET` | `/api/gateway/health` | OpenClaw health |
| `GET` | `/api/gateway/agents` | OpenClaw agent 列表 |
| `GET` | `/api/gateway/sessions` | OpenClaw session 列表 |
| `GET` | `/api/gateway/tools` | OpenClaw tools |
| `GET` | `/api/gateway/models` | OpenClaw models |
| `GET` | `/api/admin/users` | 管理员用户列表 |
| `GET` | `/api/admin/agents` | 管理员 agent 列表 |
| `GET` | `/api/admin/stats` | 管理统计 |
| `GET` | `/api/admin/tasks` | 管理任务列表 |

管理员接口必须和普通接口分开。普通用户永远不应该通过 `/api/gateway/agents` 看见全量 OpenClaw agent。

## 6. 当前 OpenClaw RPC 方法总览

玄知当前已经使用或封装到的 OpenClaw RPC 方法：

| OpenClaw 方法 | 玄知用途 |
|---|---|
| `connect` | operator 客户端握手、设备身份、scope 声明 |
| `health` | Gateway 健康检查 |
| `agents.list` | 读取 OpenClaw agent 列表 |
| `agents.create` | 创建用户对应 agent |
| `agents.update` | 更新 agent 名称、模型、展示信息 |
| `agents.files.get` | 读取 agent profile 文件 |
| `agents.files.set` | 写入 `USER.md`、`AGENTS.md` 等 profile 文件 |
| `agent.identity.get` | 读取 agent identity |
| `sessions.create` | 创建主 session 和任务 session |
| `sessions.list` | 读取 OpenClaw sessions |
| `chat.send` | 向 OpenClaw session 派发消息 |
| `tools.catalog` | 读取工具目录 |
| `skills.search` | 搜索技能 |
| `skills.install` | 安装技能 |
| `skills.status` | 查询技能状态 |
| `skills.detail` | 技能详情 |
| `skills.update` | 更新技能 |
| `skills.bins` | 技能运行环境/二进制信息 |
| `models.list` | 模型列表 |

这意味着玄知已经不是静态 WebUI，它已经具备把 OpenClaw 作为后端执行引擎调用的能力。

## 7. 多人一人一 Agent 设计

标准关系：

```text
Xuanzhi User
  -> Xuanzhi Agent Projection
    -> OpenClaw Agent
      -> OpenClaw Workspace
      -> OpenClaw Sessions
      -> Tools / Skills / Files
```

推荐命名：

```text
user.username = alice
gatewayAgentId = alice-openclaw-agent
workspace = /home/lin123/.openclaw/workspace-xuanzhi-alice
```

管理员：

```text
user.username = main
gatewayAgentId = main
workspace = /home/lin123/.openclaw/workspace
```

后端统一函数：

```text
ensureUserAgent(user)
  1. 查询玄知本地 agent 投影
  2. 不存在则创建投影
  3. 调 agents.list 查询 OpenClaw
  4. 优先按 gatewayAgentId 匹配
  5. 匹配不到按 workspace 匹配
  6. 匹配到则回写本地投影
  7. 仍不存在则 agents.create
  8. 同步 profile 文件
  9. 返回可执行 agent context
```

所有业务入口都必须调用这个函数，避免不同路由各自拼接 agent/workspace，造成串号或遗失 agent。

## 8. 多对话与并发执行机制

OpenClaw 底层已存在 session lane 和 command queue：

- 同一个 session 内命令默认串行。
- 同一个 session 的新消息会进入 steer/queue 机制。
- 不同 session 可以独立排队和执行。
- 不同 agent 可以拥有不同 workspace 和 sessions。
- OpenClaw command lane 默认 `maxConcurrent: 1`，但存在 lane concurrency 配置能力。

玄知产品层应这样表达：

```text
一个用户 = 一个 agent
一个对话 = 一个 task
一个 task = 一个 OpenClaw session
同一个 task 继续聊天 = 复用同一个 session
新建对话 = 新建另一个 session
多个用户同时使用 = 各自 agent / session 分流
```

建议并发策略：

| 维度 | 第一版建议 |
|---|---|
| 单用户同时运行任务 | 默认 2 个 |
| 全局同时运行任务 | 默认 8 个，按机器性能调整 |
| 同 session 连续输入 | 交给 OpenClaw steer/queue |
| 不同 task | 允许并行或排队 |
| 不同用户 | 互不阻塞，受全局资源限制 |

建议新增配置：

```text
XUANZHI_MAX_RUNNING_TASKS_PER_USER=2
XUANZHI_MAX_RUNNING_TASKS_GLOBAL=8
XUANZHI_TASK_QUEUE_MODE=local-first
```

前端必须显示：

- 当前运行中
- 排队中
- 等待用户审批
- 工具执行中
- 已完成
- 失败可重试

如果用户同时开多个对话，每个对话卡片都应有独立状态，不要只在全局显示一个“助手正在忙”。

## 9. 手机访问与 App 化

第一阶段优先做移动 Web，不急着原生 App。

推荐路径：

```text
P0: 响应式移动 Web
P1: PWA
P2: 移动 App Shell
P3: 更深系统能力
```

移动端入口：

```text
https://device.local/
https://<一体机局域网IP>/
https://<远程访问域名>/
```

移动端设计要求：

- 登录后直接进入“我的助手”。
- 底部导航优先：对话、任务、文件、设置。
- 不暴露 OpenClaw 术语。
- SSE 断线后自动重连。
- 上传文件要支持相册、文件、拍照。
- 长任务要支持后台查看状态。
- PWA manifest、icon、service worker、离线壳、安装提示必须补齐。

移动端不建议直接连 `18789`，全部走玄知 API。

## 10. PC 桌面应用设计

PC 端建议采用“远程壳优先”的桌面应用，不把 OpenClaw Gateway 直接暴露给桌面端。

推荐技术路线：

```text
第一版：Tauri / Electron 壳 + WebView
  -> 用户输入一体机地址
  -> 打开 https://device.local
  -> 登录玄知账号
  -> 使用自己的 agent

第二版：增加设备发现、托盘、通知、文件拖拽、自动更新

第三版：离线缓存、局域网发现、远程唤醒、诊断工具
```

PC 应用连接链路：

```text
PC App
  -> 设备发现或手动输入地址
  -> 玄知 Web/API
  -> 玄知 API 代连 OpenClaw
  -> OpenClaw Gateway
```

不建议：

- PC App 直接连接 `ws://device:18789`
- PC App 持有 OpenClaw operator/admin token
- 普通用户在 PC App 内看到全量 OpenClaw Control UI

推荐 PC 端产品能力：

- 记住一体机地址
- 多设备切换
- 系统托盘
- 任务完成通知
- 文件拖拽上传
- 打开/下载任务产物
- 管理员诊断页

## 11. 安全边界

必须坚持的原则：

- OpenClaw Gateway 不作为公网用户入口。
- 玄知 API 是唯一产品入口。
- 用户认证、权限、agent 归属、task 归属都在玄知 API 校验。
- 普通用户不能调用全局 Gateway 管理接口。
- 所有 task、message、file、approval、artifact 都按 owner 校验。
- 后端不能信任前端传来的用户身份字段。
- 日志不能打印登录 token、stream token、OpenClaw password、设备 token。
- 管理员能力必须独立路由和独立 UI。

生产建议：

- 使用 HTTPS。
- 使用 httpOnly cookie 或短期 access token + refresh token。
- SSE 使用短期 stream token。
- `/api/gateway/*` 拆分为普通安全接口和管理员诊断接口。
- OpenClaw `18789` 仅绑定本机，或只允许反向代理/内网管理访问。
- 账号文件迁移到 SQLite 前，至少保证文件权限和备份策略。

## 12. 运维与一体机交付

一体机应该像一个可维护设备，而不是一个开发服务器。

建议进程：

```text
openclaw-gateway.service
  -> OpenClaw Gateway :18789

xuanzhi-api.service
  -> Fastify API :3000

xuanzhi-web
  -> 构建后的静态资源，由 nginx/caddy 提供

nginx/caddy
  -> HTTPS :443
  -> /api 反代 :3000
  -> / 静态资源
```

建议管理页展示：

- OpenClaw 是否在线
- OpenClaw runtime version
- Gateway URL
- 已注册用户数
- 已绑定 agent 数
- 当前运行任务数
- 排队任务数
- 最近失败任务
- 磁盘空间
- workspace 占用
- 最近同步失败原因

建议故障恢复：

- OpenClaw 离线：提示管理员启动服务。
- agent 丢失：按 workspace 自动找回，找不到则重建。
- profile 同步失败：本地保留，允许重试。
- session 丢失：任务显示为需要恢复或重新开始。
- API 重启：用户重新登录即可恢复自己的 agent 映射。

## 13. 为什么不是“没含金量”

如果产品只是把 OpenClaw Control UI 包一层壳，确实含金量不高。

真正的含金量在这几层：

1. 多人账号体系：OpenClaw 有 agent，玄知定义“人和 agent 的产品关系”。
2. 权限隔离：普通用户只看到自己的 agent、任务、文件、session。
3. 任务体验：把 session、工具执行、审批、文件产物变成用户能理解的任务流。
4. 一体机交付：服务管理、移动访问、PC 客户端、设备发现、运维面板。
5. 垂直场景模板：不同团队/岗位的默认助手 profile、工具组合、工作流。
6. 可靠性：断线重连、排队、失败重试、同步修复、管理员诊断。
7. 跨端体验：手机、Web、PC 共用同一个账号和 agent。

OpenClaw 是发动机。玄知应该做方向盘、座舱、钥匙、仪表盘、权限系统和交付包装。

## 14. 产品路线图

### P0：闭环正确

- 完成 `ensureUserAgent(user)` 收敛。
- 注册后自动创建或绑定 OpenClaw agent。
- 登录后只返回当前用户 agent。
- 发消息前强制校验 task owner 和 agent owner。
- SSE 校验 owner。
- 管理员可查看用户-agent 对照表。
- profile 能同步到 OpenClaw 文件。

### P1：多人可用

- 普通用户工作台去 OpenClaw 化。
- 新建多个对话，每个对话独立 task/session。
- 显示运行中、排队、审批、失败状态。
- 管理员能重建 agent、重试 profile 同步。
- 文件空间按用户隔离。
- 增加基础并发限制。

### P2：一体机产品化

- 上 HTTPS 统一入口。
- 构建移动响应式体验。
- 增加 PWA manifest、icon、service worker。
- 增加设备状态页和诊断页。
- 后端服务 systemd 化。
- 账号和任务状态迁移 SQLite。
- 增加备份与恢复策略。

### P3：客户端生态

- PC 桌面应用。
- 移动 App Shell。
- 局域网设备发现。
- 系统通知。
- 文件拖拽上传。
- 多一体机切换。
- 远程访问方案。

### P4：垂直场景含金量

- 会议助手模板。
- 文件整理助手模板。
- 销售/客服助手模板。
- 研发/运维助手模板。
- 门店经营助手模板。
- 私有知识库和团队工具包。
- Agent 技能市场和管理员审批。

## 15. 验收标准

第一阶段完成后，必须能验证：

1. Alice 注册后自动拥有 Alice 的 agent。
2. Bob 注册后自动拥有 Bob 的 agent。
3. Alice 看不到 Bob 的 agent、task、message、file、session。
4. Bob 看不到 Alice 的 agent、task、message、file、session。
5. `main` 能看到所有用户和 agent 绑定状态。
6. Alice 和 Bob 能同时发起任务。
7. Alice 能同时开两个对话，两个对话对应不同 session。
8. Alice 在同一个对话里连续发消息时复用同一个 session。
9. OpenClaw agent 被删除后，系统能自动找回或提示管理员修复。
10. API 重启后，用户重新登录仍能找回自己的 agent。
11. 手机浏览器能登录并访问自己的 agent。
12. PC 客户端或浏览器能通过一体机地址访问同一套产品。

## 16. 文档索引

本总纲是后续设计入口，专项内容继续参考：

- `docs/多人一人一Agent产品设计.md`
- `docs/WebUI移动端与App化设计.md`
- `docs/PC桌面应用与一体机连接设计.md`

后续新增文档建议：

- `docs/接口权限矩阵.md`
- `docs/一体机部署手册.md`
- `docs/管理员运维手册.md`
- `docs/移动端交互规范.md`
- `docs/桌面客户端技术方案.md`
- `docs/OpenClaw能力边界与玄知产品增值点.md`

已补充的专项文档：

- `docs/当前版本评估与改进建议.md`
- `docs/OpenClaw密码分析技能开发指南.md`
- `docs/OpenClaw插件设计规范与玄知接入指南.md`
