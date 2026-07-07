# Agent 模板、实例与存储分配设计

更新时间：2026-07-02

本文是当前新线的落地规则。后续开发默认遵守这里的边界：注册流程统一，Agent 类型模板化，用户数据按 Agent 实例隔离。

## 1. 核心结论

```text
镜像 = 公共模板
容器 = 某个 Agent 实例的运行进程
volume = 某个 Agent 实例的持久化数据盘
数据库 = 用户、模板、实例、容器、状态的索引
```

不为每一种 Agent 写一套注册流程。注册流程只认统一模板字段：

```text
templateId
runtimeType
image
sidecarPort
capabilities
resourcePolicy
modelPolicy
networkPolicy
```

OpenClaw 是第一个模板，不是平台中心。

## 2. 当前仓库目录

```text
apps/
  api/                         统一后端、用户、任务、Agent 调度、Runtime 协议
  web/                         用户端和管理端前端

packages/
  shared/                      前后端共享类型

templates/
  agents/
    openclaw/                  OpenClaw Agent 镜像模板

deploy/
  docker-compose.server.yml    一体机当前可运行基线
  nginx/                       反向代理配置
  smoke-*.sh                   一体机验收脚本

docs/
  统一Agent Runtime协议.md
  Agent模板实例与存储分配设计.md
  过去架构归档/
```

`templates/agents/<agent-name>` 是模板源码目录。不要再把 `xuanzhi-agent-*` 测试目录散放到仓库根目录。

## 3. OpenClaw 主文件位置

源码模板：

```text
templates/agents/openclaw/
  Dockerfile
  start.sh
  agent.json
  sidecar/main.mjs
```

容器内部：

```text
/app
  OpenClaw 基础镜像自带主程序
  /app/sidecar/main.mjs
  /app/start.sh
  /app/agent.json

/workspace
  每个 Agent 实例的持久化数据
```

镜像里的 `/app` 是公共程序层。不要把用户文件、会话、记忆写进 `/app`。

## 4. 用户 Agent 如何分配

MVP 当前基线：

```text
所有用户 -> API -> 共享 openclaw-sidecar
```

这个形态只用于保证登录、对话、SSE、工具事件和模型链路可用。

正式目标：

```text
user_a
  agent_a1 -> container_a1 -> volume_a1:/workspace

user_b
  agent_b1 -> container_b1 -> volume_b1:/workspace
```

也就是说，最终不是“一种 Agent 一个容器”，而是“一个用户的一个 Agent 实例一个容器”。

## 5. 注册流程

推荐产品流程保持统一：

```text
1. 用户注册：只创建 users 记录和一个未初始化的默认 agents 记录
2. 前端进入 Agent 初始化页
3. 用户选择 Agent 模板，例如 openclaw-standard
4. 用户填写身份、偏好、Agent 名称
5. 前端调用 /api/agents/:agentId/initialize
6. 后端写入 profile/templateId
7. 后端创建或排队创建 Docker volume
8. 后端创建 Docker container
9. 后端启动容器
10. 后端健康检查 sidecar /health
11. 写回 runtime 信息
12. 前端显示 ready 后进入聊天界面
```

不同 Agent 的差异只放在模板中，不进入注册主流程。

当前代码也保留“注册时自动准备专属容器”的开关，用于管理员批量预创建或测试：

```text
XUANZHI_AGENT_PROVISION_ON_REGISTER=false
XUANZHI_AGENT_START_ON_REGISTER=true
```

默认仍为 `false`，原因是产品主流程应让用户先选择模板并看到初始化进度。打开 `XUANZHI_AGENT_PROVISION_ON_REGISTER=true` 后，注册会跳过选择页里的容器创建等待，直接使用默认 `openclaw-standard` 做预创建：

```text
create user
  -> create default agent
  -> docker volume create xuanzhi-agent-workspace-<agentId>
  -> docker create xuanzhi-agent-<agentId>
  -> docker start xuanzhi-agent-<agentId>
  -> 写回 containerName / volumeName / sidecarInternalUrl / sidecarUrl
```

如果容器创建失败，用户注册本身不会回滚，默认 Agent 会标记为 `error`，响应里会带 `agentProvisioning.ok=false` 和错误信息。这样可以避免 Docker 权限或镜像问题直接阻断用户账号创建。

前端初始化页现在包含：

```text
选择 Agent 模板
  -> 填写身份信息
  -> 填写偏好设置
  -> 命名并确认
  -> 显示正在写入配置 / 创建容器 / 等待健康检查 / ready
```

## 6. 数据库存储建议

第一阶段最少需要：

```text
users
  id
  username
  password_hash
  role
  created_at

agent_templates
  id
  name
  runtime_type
  image
  version
  sidecar_port
  capabilities_json
  resource_policy_json
  model_policy_json
  network_policy_json

agents
  id
  user_id
  template_id
  runtime_type
  status
  host_id
  container_id
  container_name
  volume_name
  sidecar_internal_url
  sidecar_url
  created_at
  updated_at

runtime_sessions
  id
  user_id
  agent_id
  runtime_session_key
  status
  started_at
  ended_at

messages
  id
  user_id
  agent_id
  session_id
  task_id
  role
  content
  status
  created_at
```

用户上传文件和 Agent 生成文件可以先保存在平台文件空间，同时保留 `agent_file_refs` 指向容器内路径。后续如果要让 Agent 直接读写用户文件，需要通过 sidecar 做受控同步，不让前端直接操作 Docker volume。

## 7. Volume 命名和内容

命名规则：

```text
containerName = xuanzhi-agent-<agentId>
volumeName    = xuanzhi-agent-workspace-<agentId>
networkName   = xuanzhi-agent-net
```

volume 挂载到容器：

```text
volumeName:/workspace
```

OpenClaw 模板内的持久化目录：

```text
/workspace/.openclaw
/workspace/config
/workspace/files
/workspace/sessions
/workspace/memory
/workspace/skills
```

这里的数据属于某个 Agent 实例，不属于公共镜像。

## 8. Docker 网络

当前 Compose 使用：

```text
platform-net  nginx / web / api / postgres / redis
agent-net     api / openclaw-sidecar
```

Compose 已把 `agent-net` 显式命名为 Docker 网络：

```text
xuanzhi-agent-net
```

未来动态创建的 Agent 容器也加入同一个 `xuanzhi-agent-net`。API 通过容器名访问：

```text
http://xuanzhi-agent-<agentId>:8787
```

不要给每个正式 Agent 容器映射宿主机端口。`18790:8787` 只用于人工调试。

## 9. 后端分层

```text
AgentTemplate
  描述模板，不创建用户

HostRuntime
  负责 Docker network / volume / container 生命周期

SidecarClient
  负责 HTTP/NDJSON 协议通信

AgentOrchestrator
  负责把 RuntimeEvent 投影成消息、任务、工具、文件事件

Auth/Register
  只创建用户和默认 Agent，不写某个 Runtime 私有逻辑
```

后端不应该直接依赖 OpenClaw Gateway 私有协议。OpenClaw 私有事件由 `templates/agents/openclaw/sidecar/main.mjs` 转换为统一 RuntimeEvent。

## 10. 当前已整理

- OpenClaw 模板源码已移动到 `templates/agents/openclaw`。
- Compose 构建路径已改为 `../templates/agents/openclaw`。
- Compose 的 agent 网络已显式命名为 `xuanzhi-agent-net`。
- 动态创建容器后，后端会把 `sidecarUrl` 写为可访问的 `sidecarInternalUrl`。
- OpenClaw 模板 README 已明确 `/app` 与 `/workspace` 的边界。
- 注册流程已接入可选的专属容器准备/启动开关；默认关闭，避免破坏当前共享 sidecar 基线。

## 11. 后续必须继续做

```text
1. 把用户、Agent、消息从 MemoryStore 迁到 PostgreSQL。
2. 注册后异步创建专属容器，而不是长期共享 openclaw-sidecar。
3. 前端增加 Agent 启动状态：deploying / starting / ready / error。
4. 管理后台增加容器健康、volume、镜像版本、最近错误。
5. 每个模板都必须有 smoke 脚本验证 /health、/agent/status、/agent/chat/stream。
6. 清理一体机旧 prototype 镜像和测试容器前必须先人工确认。
```
