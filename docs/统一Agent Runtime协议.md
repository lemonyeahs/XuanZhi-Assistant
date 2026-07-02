# 统一 Agent Runtime 协议

更新时间：2026-07-02

本文定义新线后端与各类 Agent Docker 容器之间的统一协议。OpenClaw 只是第一个 Agent Runtime，不应该成为后端架构本身。后续 OpenCode、专业领域 Agent、企业内部 Agent 都必须通过同一套 sidecar 协议接入。

## 1. 目标

```text
前端
  -> 玄知 API
  -> AgentOrchestrator
  -> AgentRuntimeClient
  -> Docker 容器内 Sidecar
  -> 具体 Runtime：OpenClaw / OpenCode / 其它 Agent
```

后端只处理统一 RuntimeEvent，不直接依赖某个 Runtime 的私有事件格式。

## 2. 每个 Agent 镜像必须包含什么

标准镜像结构：

```text
/app/sidecar
  统一 HTTP 接口适配层

/app/runtime
  可选。具体 Agent Runtime 或包装脚本

/workspace
  用户持久化工作区，由 Docker volume 挂载
```

容器内 sidecar 必须监听：

```text
0.0.0.0:8787
```

平台 API 只访问 sidecar，不直接访问 Runtime 私有端口。

## 3. 必须实现的 HTTP 接口

```text
GET  /health
GET  /agent/status
POST /agent/chat/stream
```

兼容接口：

```text
POST /agent/chat
```

`/agent/chat` 可以保留用于 smoke 测试和旧客户端，但浏览器对话主链路必须使用 `/agent/chat/stream`。

## 4. /agent/chat/stream 请求

请求体：

```json
{
  "message": "用户输入",
  "taskId": "task_xxx",
  "sessionKey": "可选会话 key",
  "agentId": "运行时内部 agent id",
  "userId": "user_xxx",
  "model": "可选模型名"
}
```

响应格式：

```text
content-type: application/x-ndjson; charset=utf-8
```

每一行是一个 JSON 事件。

## 5. 标准事件

状态事件：

```json
{"type":"status","status":"running","text":"Agent is running","runtimeType":"openclaw"}
```

文本增量：

```json
{"type":"delta","content":"当前已经生成的内容或新增内容"}
```

工具调用：

```json
{"type":"tool","id":"tool_1","name":"read_file","status":"running","arguments":{"path":"README.md"}}
```

工具结果：

```json
{"type":"tool","id":"tool_1","name":"read_file","status":"done","result":"..."}
```

文件产物：

```json
{"type":"file.created","path":"/workspace/report.md","name":"report.md","mimeType":"text/markdown"}
```

最终结果：

```json
{"type":"final","ok":true,"runtimeType":"openclaw","content":"最终回复","exitCode":0}
```

错误：

```json
{"type":"error","ok":false,"error":"错误信息","content":"可选已生成内容"}
```

## 6. 后端投影规则

后端 `AgentOrchestrator` 将标准 RuntimeEvent 投影为产品事件：

```text
status      -> assistant message planSteps + message.updated
delta       -> assistant message content + message.updated
tool        -> toolCalls / planSteps + message.updated
file.created -> file.asset.created
final       -> assistant message completed + task completed
error       -> assistant message failed + task failed
```

相关代码：

```text
apps/api/src/runtime/runtimeProtocol.ts
apps/api/src/runtime/sidecarClient.ts
apps/api/src/runtime/agentOrchestrator.ts
```

## 7. 新 Agent 模板接入步骤

新增一个模板目录：

```text
templates/agents/<agent-name>/
  Dockerfile
  start.sh
  agent.json
  sidecar/main.mjs
```

然后在后端注册模板：

```text
apps/api/src/runtime/agentTemplates.ts
```

模板需要声明：

```text
id
name
runtimeType
image
sidecarPort
capabilities
```

只要镜像实现统一 sidecar 协议，后端不需要为每个 Agent 写一套聊天逻辑。

## 8. 当前 OpenClaw 模板状态

当前 OpenClaw 模板：

```text
templates/agents/openclaw
image: xuanzhi/agent-openclaw:2026.6.10-baseline
sidecar port: 8787
```

它已经提供：

```text
GET  /health
GET  /agent/status
POST /agent/chat
POST /agent/chat/stream
```

注意：

```text
OpenClaw Gateway 当前版本不支持 --host 0.0.0.0，只能回退 loopback。
因此平台 API 不应该直接连接容器内 Gateway。
OpenClaw 私有 Gateway 事件应由容器内 sidecar 读取并转换为标准 RuntimeEvent。
```

当前实现策略：

```text
1. sidecar 优先以 gateway-client/backend 身份连接容器内 OpenClaw Gateway。
2. Gateway 原生事件流可用时，/agent/chat/stream 会输出分段 delta、status、tool/file/final。
3. Gateway 原生事件流不可用时，sidecar 回退到 openclaw agent --json CLI 包装，仍保持同一套 NDJSON 协议。
4. API 和前端只依赖统一 RuntimeEvent，不感知 OpenClaw 内部走 Gateway 还是 CLI。
```

## 9. 后续必须补齐

```text
1. Sidecar 的 tool/file 事件标准化要继续完善。
2. HostRuntime 创建容器时要把 template capabilities 写入数据库。
3. PostgreSQL 落地后，agent_templates / user_agents / runtime_sessions / messages 必须持久化。
4. 每个模板要提供 smoke 脚本，验证 /health、/agent/status、/agent/chat/stream。
5. 管理后台要能看到每个 Agent 的 runtimeType、templateId、container health，但普通用户不看 Docker 字段。
```

## 10. 当前阶段验收命令

本地代码改动后先跑：

```powershell
node --check templates\agents\openclaw\sidecar\main.mjs
corepack pnpm --filter @xuanzhi/api build
corepack pnpm --filter @xuanzhi/web build
```

同步到一体机后，重建当前基线服务：

```bash
docker compose --env-file deploy/.env.server -f deploy/docker-compose.server.yml up -d --build openclaw-sidecar api
```

然后验证统一 Runtime sidecar 流：

```bash
bash deploy/smoke-runtime-sidecar-stream.sh
```

这个 smoke 的成功标准：

```text
1. /health 返回 ok=true，并包含 runtimeType、sidecarProtocolVersion、capabilities。
2. /agent/status 返回 ok=true，并能看到当前 runtime 与模型配置。
3. /agent/chat/stream 至少输出 status 事件。
4. /agent/chat/stream 必须输出 delta 或 final。
5. 最终必须输出 ok=true 的 final 事件。
```

如果 Gateway 私有 WebSocket 握手失败，OpenClaw sidecar 可以退回 CLI 流式包装，但仍必须保持同一套 NDJSON 事件格式。平台 API 和前端不能感知 OpenClaw 内部具体走 Gateway 还是 CLI。

2026-07-02 一体机验收结果：

```text
openclaw-sidecar health: ok
openclaw-sidecar status: ok
/agent/chat/stream: ok
实际路径: OpenClaw Gateway event stream connected
delta: 分段输出
final: ok=true
```

2026-07-02 本地自动化测试结果：

```text
apps/api: 8 个测试文件，61 个测试通过。
apps/web: 构建通过。
SidecarClient 已增加 NDJSON 流式解析测试，覆盖 status、delta、tool、final 以及缺少 final 的错误路径。
```

运行时分流规则：

```text
runtimeType/templateId 表示 Agent 计划使用的模板或未来运行时类型。
真正进入 sidecar 主链路必须有可连接的 sidecarUrl 或全局 XUANZHI_AGENT_SIDECAR_URL。
没有 sidecarUrl 的 Agent 即使 templateId 是 openclaw-standard，也仍走 legacy-openclaw，直到容器创建并写回 sidecarUrl。
```

UI 收尾规则：

```text
1. Runtime final 事件到达后，assistant message 必须进入 completed。
2. final 之后所有 pending/running planSteps 必须收尾为 done，避免执行详情继续转圈。
3. 异步 status 探测可能晚于 final 返回，不允许把 completed/failed 消息降级回 streaming。
4. OpenClaw session 已完成时，任务列表合并不能继续保留本地 running 状态。
```

2026-07-02 真实服务对话验收：

```text
入口: http://192.168.50.2:8080
操作: 注册临时用户 -> 创建任务 -> 发送消息 -> 查询任务与消息
结果: task.status=completed
结果: assistant.status=completed
结果: planSteps 全部 done
```

一体机现有 OpenClaw 镜像/容器整理：

```text
当前主线容器:
  xuanzhi-platform-openclaw-sidecar-1
  image: xuanzhi/agent-openclaw:2026.6.10-baseline

旧测试容器:
  xuanzhi-agent-openclaw-test
  image: xuanzhi/agent-openclaw:2026.6.10-prototype.5
  port: 18790 -> 8787

历史镜像:
  xuanzhi/agent-openclaw:2026.6.10-prototype.1
  xuanzhi/agent-openclaw:2026.6.10-prototype.2
  xuanzhi/agent-openclaw:2026.6.10-prototype.3
  xuanzhi/agent-openclaw:2026.6.10-prototype.4
  xuanzhi/agent-openclaw:2026.6.10-prototype.5
  xuanzhi/openclaw-runtime:2026.5.22-local
```

这些旧镜像和 `xuanzhi-agent-openclaw-test` 暂不删除。它们应标记为历史测试资产；当前主线只依赖 `2026.6.10-baseline` 和 compose 内的 `openclaw-sidecar`。
