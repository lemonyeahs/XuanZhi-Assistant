# Agent 容器会话映射与前端展示

玄知前端只展示平台语义里的 `Task` 和 `Message`。Agent 容器内部的 OpenClaw session 不直接暴露给前端，而是由后端映射为现有对话列表和聊天记录。

## 映射目标

- 用户仍然在左侧“对话”列表中查看历史会话。
- 主会话 `main` 继续作为 Agent 头像进入的主对话，不混入普通历史会话列表。
- 打开任意历史会话时，聊天区展示 Agent 容器内持久化的 transcript。
- 前端不需要知道 OpenClaw 的 session 文件路径或运行时 Agent ID。

## 容器内存储

每个 Agent 容器内，OpenClaw session 存储在：

```text
/workspace/.openclaw/agents/main/sessions/
  sessions.json
  <sessionId>.jsonl
  <sessionId>.trajectory.jsonl
```

容器内部运行时 Agent ID 通常是 `main`。平台 Agent ID 仍然是 `agent_xxx`。

## Sidecar 接口

Agent sidecar 提供两个只读接口：

```text
GET /agent/sessions
GET /agent/sessions/:sessionKey/messages
```

`/agent/sessions` 读取 `sessions.json`，输出平台友好的会话元数据：

```json
{
  "ok": true,
  "sessions": [
    {
      "sessionId": "57ad...",
      "sessionKey": "agent:main:main",
      "title": "主对话",
      "status": "completed",
      "createdAt": "2026-07-03T07:19:53.840Z",
      "updatedAt": "2026-07-03T07:52:03.246Z"
    }
  ]
}
```

`/agent/sessions/:sessionKey/messages` 读取对应 JSONL，并转换为平台消息结构。对用户消息会剥离内部 bootstrap 前缀，只保留 `--- USER MESSAGE ---` 后的真实输入。

## 后端 Task 映射

`TaskService.listTasksForUser` 会合并三类来源：

- 平台本地 task
- 旧 Gateway session task
- Agent 容器 sidecar session task

容器内部 session key 会从：

```text
agent:main:<suffix>
```

映射为平台稳定 key：

```text
agent:<platformAgentId>:<suffix>
```

Task ID 使用映射后的 session key 生成：

```text
session_agent_<platformAgentId>_<suffix>
```

因此容器重启、平台重启后，同一个容器 session 仍然会映射到同一个前端会话项。

## 后端 Message 映射

`MessageService.listMessages(taskId)` 会：

1. 查找平台 task。
2. 如果 task 带有 sidecar session key，调用 Agent 容器读取历史消息。
3. 把容器消息转换为平台 `Message`。
4. 与本地实时消息合并去重。

这保证了流式回复期间前端能看到实时消息，刷新或重新登录后又能从容器 transcript 恢复完整历史。

## 容器丢失恢复

如果 Agent 记录仍然存在，但 Docker 容器被删除：

- 技能接口和运行时准备逻辑会检测 `inspect.exists === false`。
- 后端会重新 `prepareAgentContainer` 并 `startAgentContainer`。
- 只要原 Docker volume 未删除，历史 session 文件会保留并重新显示。

## 前端展示约定

前端继续使用现有组件：

- `Sidebar` 显示非 main 的历史会话。
- 点击 Agent 头像打开 main 会话。
- `ChatPanel` 展示 `GET /api/tasks/:taskId/messages` 返回的消息。

不要在前端新增独立的 session 面板。会话持久化属于后端映射职责，前端只消费 Task/Message。
