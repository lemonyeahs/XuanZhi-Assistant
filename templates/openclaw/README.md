# OpenClaw 标准 Agent 容器模板

这个模板遵循下一代架构里的标准容器模型：

```text
agent container
  /app/runtime      OpenClaw Runtime
  /app/sidecar      Xuanzhi Sidecar
  /workspace        用户持久化 Volume
```

平台后端只访问 Sidecar：

```text
GET  /health
GET  /agent/status
POST /agent/chat
```

OpenClaw Gateway 只在容器内部监听 `127.0.0.1:18789`，不直接暴露给用户或浏览器。

容器内 `HOME`、`WORKSPACE` 都固定到 `/workspace`，确保 OpenClaw 默认状态目录、默认 workspace 和 Docker volume 是同一个持久化位置。

## 构建

```bash
docker build \
  -t xuanzhi/agent-openclaw:2026.6.10-baseline \
  templates/openclaw
```

## 单机隔离测试

为了人工调试，可以临时映射 Sidecar 端口。正式平台部署时不应映射宿主机端口，而应由 API 容器通过 Docker 内网访问。

```bash
docker volume create xuanzhi-agent-openclaw-test

docker run -d \
  --name xuanzhi-agent-openclaw-test \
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
curl -X POST http://127.0.0.1:18790/agent/chat \
  -H 'content-type: application/json' \
  -d '{"message":"你好，用一句话介绍你自己"}'
```

当前基线验证结果：

- 容器可在 `linux/arm64` 服务器上构建。
- Sidecar 可通过 `:8787` 提供 `/health` 和 `/agent/status`。
- 容器内 OpenClaw Gateway 可正常启动，并识别本地 vLLM 模型：`vllm/Qwen3.6-35B-A3B-NVFP4`。
- `/agent/chat` 已在一体机上验证可返回 assistant 文本，例如 `openclaw docker ok`。

下一步需要在 OpenClawAdapter 中补齐：

1. 稳定容器初始化时默认 agent/session 的创建与复用。
2. 将 OpenClaw Gateway 事件投影为玄知 RuntimeEvent。
3. 补齐 history、events、files、skills 等标准 Sidecar API。

## 导出本地镜像文件

```bash
docker save \
  -o xuanzhi-agent-openclaw-2026.6.10-baseline-linux-arm64.tar \
  xuanzhi/agent-openclaw:2026.6.10-baseline
```

导入：

```bash
docker load -i xuanzhi-agent-openclaw-2026.6.10-baseline-linux-arm64.tar
```

## 生产化缺口

当前 Sidecar 是最小原型，仅用于验证镜像结构和调用链。后续必须补齐：

- SSE `/agent/events`。
- `/agent/history`。
- 技能安装 `/agent/skills/install`。
- OpenClaw Gateway 事件到玄知 RuntimeEvent 的完整投影。
- 认证 token 校验。
- 健康检查区分 Sidecar、Runtime、模型服务。
