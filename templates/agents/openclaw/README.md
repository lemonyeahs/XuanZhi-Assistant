# OpenClaw Agent Template

这个目录是 OpenClaw 标准 Agent 的镜像模板源码。它不是用户数据目录，也不是宿主机 OpenClaw 安装目录。

## 目录职责

```text
templates/agents/openclaw/
  Dockerfile          构建 xuanzhi/agent-openclaw 镜像
  start.sh            容器入口，启动 OpenClaw Gateway 和 sidecar
  agent.json          模板元信息，供模板商店和后端注册使用
  sidecar/main.mjs    玄知统一 Runtime 协议适配层
```

## 容器内分配

```text
/app
  OpenClaw 基础镜像自带主程序
  /app/sidecar/main.mjs
  /app/start.sh
  /app/agent.json

/workspace
  用户或 Agent 实例的持久化工作区，由 Docker volume 挂载
```

OpenClaw Gateway 只在容器内部监听 `127.0.0.1:18789`。平台 API 不直接连接 Gateway，而是访问 sidecar：

```text
GET  /health
GET  /agent/status
POST /agent/chat/stream
POST /agent/chat
```

## 数据边界

镜像内容是公共模板，多个用户可以共用同一个镜像。运行时数据必须放到每个 Agent 实例自己的 volume：

```text
/workspace/.openclaw
/workspace/config
/workspace/files
/workspace/sessions
/workspace/memory
/workspace/skills
```

正式形态是：

```text
用户 A 的 Agent -> 同一镜像 -> volume_A:/workspace
用户 B 的 Agent -> 同一镜像 -> volume_B:/workspace
```

当前运行形态是一 Agent 一容器、一 Agent 一 sidecar、一 Agent 一 workspace volume。共享 `openclaw-sidecar` 和 `dev-sidecar` profile 属于旧线，不再作为开发、部署或 smoke test 入口。

## 构建

```bash
bash deploy/bin/agent-image-build.sh
```

修改 sidecar 后，如果要让已有 Agent 容器使用新代码，还需要保留 workspace volume 重建容器：

```bash
bash deploy/bin/agent-rebuild.sh --all
```

## 单独调试

人工调试时可以临时映射 sidecar 端口。正式平台部署时不要为每个 Agent 容器映射宿主机端口，应让 API 通过 `xuanzhi-agent-net` 内网访问。

```bash
docker volume create xuanzhi-agent-openclaw-test

docker run -d \
  --name xuanzhi-agent-openclaw-test \
  --network xuanzhi-agent-net \
  --memory 4g \
  --cpus 2 \
  --pids-limit 512 \
  --restart no \
  -p 18790:8787 \
  -v xuanzhi-agent-openclaw-test:/workspace \
  --add-host host.docker.internal:host-gateway \
  -e MODEL_BASE_URL=http://host.docker.internal:8000/v1 \
  -e MODEL_NAME=Qwen3.6-35B-A3B-NVFP4 \
  -e MODEL_API_KEY=EMPTY \
  xuanzhi/agent-openclaw:2026.6.10-baseline
```

检查：

```bash
curl http://127.0.0.1:18790/health
curl http://127.0.0.1:18790/agent/status
curl -N -X POST http://127.0.0.1:18790/agent/chat/stream \
  -H 'content-type: application/json' \
  -d '{"message":"hello"}'
```

## 当前缺口

- `/agent/chat/stream` 已作为主链路，但 tool/file 事件映射还要继续增强。
- `/agent/history` 和技能安装接口还没有做成完整产品能力。
- 注册时创建专属容器和独立 volume 的流程还需要接入数据库与异步任务。
