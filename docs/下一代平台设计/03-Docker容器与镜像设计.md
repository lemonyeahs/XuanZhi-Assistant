# 03. Docker 容器、镜像与运行中配置

## 1. 容器模型

每个 Agent 实例一个容器：

```
agent container
  /app/sidecar
  /app/runtime
  /workspace
    sessions/
    files/
    memory/
    skills/
    config/
```

容器中至少两个逻辑进程：

- Runtime：OpenClaw/OpenCode/Hermes。
- Sidecar：玄知标准协议代理。

可以用 `tini`、`s6-overlay` 或自写 supervisor 启动。

---

## 2. 镜像分层

建议镜像分 4 层：

```
base image
  -> sidecar base
      -> runtime image
          -> template image
```

### 2.1 base image

包含：

- Linux arm64/amd64 基础环境。
- ca-certificates。
- tini/s6。
- 非 root 用户。

### 2.2 sidecar base

包含：

- 玄知 Sidecar。
- 标准 API。
- 技能安装器。
- 配置加载器。
- 事件上报器。

### 2.3 runtime image

包含：

- OpenCode 或 Hermes 或 OpenClaw。
- Runtime 依赖。
- Adapter。

### 2.4 template image

包含：

- 默认配置。
- 推荐技能预装选项。
- 启动脚本。
- 模板 manifest。

---

## 3. Dockerfile 标准

```dockerfile
FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git tini \
  && rm -rf /var/lib/apt/lists/* \
  && useradd -m -u 10001 agent

COPY sidecar /app/sidecar
COPY runtime /app/runtime
COPY start.sh /app/start.sh

RUN chmod +x /app/start.sh

USER agent
ENV WORKSPACE=/workspace
VOLUME ["/workspace"]
EXPOSE 8787

ENTRYPOINT ["tini", "--"]
CMD ["/app/start.sh"]
```

---

## 4. agent.json

每个镜像必须对应一个模板声明：

```json
{
  "id": "opencode-standard",
  "name": "OpenCode 标准版",
  "runtimeType": "opencode",
  "version": "1.0.0",
  "image": "xuanzhi/agent-opencode:1.0.0",
  "architectures": ["linux/arm64", "linux/amd64"],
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
    "supportsApi": true
  },
  "skillPolicy": {
    "supportsHotInstall": true,
    "requiresRestartAfterInstall": false
  }
}
```

---

## 5. 容器启动参数

```bash
docker run -d \
  --name xuanzhi-agent-<agentId> \
  --network xuanzhi-agent-net \
  --memory 4g \
  --cpus 2 \
  --pids-limit 512 \
  --restart no \
  -v xuanzhi-agent-<agentId>:/workspace \
  -e XUANZHI_AGENT_ID=<agentId> \
  -e XUANZHI_API_URL=http://api:3000 \
  -e XUANZHI_TOKEN=<sidecar-token> \
  -e MODEL_PROVIDER=<provider> \
  -e MODEL_ENDPOINT=<endpoint> \
  xuanzhi/agent-opencode:1.0.0
```

不能允许普通用户控制：

- `--privileged`
- `--network host`
- `-v /:/host`
- `--cap-add`
- Docker socket 挂载

---

## 6. 运行中的容器如何加入技能

### 6.1 推荐流程

```
用户点击安装技能
  -> API 校验权限和技能兼容性
  -> Host Agent 调容器 Sidecar
  -> Sidecar 下载/接收技能包
  -> 解压到 /workspace/skills/<skillId>/<version>
  -> 写入 /workspace/config/skills.json
  -> Runtime 热加载或 Sidecar 通知重启
```

### 6.2 Sidecar 安装 API

```http
POST /agent/skills/install
Content-Type: application/json

{
  "skillId": "crypto.signer",
  "version": "1.0.0",
  "packageUrl": "https://platform/internal/skills/...",
  "sha256": "...",
  "config": {
    "enabled": true
  },
  "secrets": {
    "SIGNING_KEY": "secret_ref_xxx"
  }
}
```

Sidecar 返回：

```json
{
  "ok": true,
  "requiresRestart": false,
  "installedPath": "/workspace/skills/crypto.signer/1.0.0"
}
```

### 6.3 热加载还是重启

| Runtime | 推荐 |
| --- | --- |
| OpenCode | 先通过 Sidecar 管理技能，不改 Runtime；需要时重启 |
| OpenClaw | 如果支持 skills reload，可热加载 |
| Hermes | 技能/记忆系统强，优先研究其原生加载方式 |
| 通用 Runtime | 默认安装后重启容器最稳 |

MVP 可以先做：

- 技能安装到 Volume。
- 更新配置。
- 标记 `restart_required`。
- 用户点击“重启生效”。

---

## 7. 镜像更新与升级

升级流程：

1. 管理员发布模板新版本。
2. 用户或管理员点击升级。
3. 停止容器。
4. 保留 Volume。
5. 用新镜像启动。
6. Sidecar 运行迁移脚本。
7. 健康检查通过后更新版本。

失败回滚：

- 保留旧镜像版本字段。
- 升级前记录旧 container config。
- 新容器失败则用旧镜像重新启动。

---

## 8. DGX Spark 类小主机注意事项

- 所有镜像必须 `linux/arm64`。
- 不要下载 x86_64 二进制。
- 本地模型服务独立容器化，不放进每个 Agent 容器。
- GPU 任务要排队，不让多个重型 Agent 抢同一 GPU。
- Volume 和镜像缓存要定期清理。

---

## 9. 一用户一 Docker 是否可行

MVP 可行，但建议概念上叫“一 Agent 实例一 Docker”。

如果产品第一版限制每个用户一个 Agent，那么效果等同于一用户一 Docker。

未来扩展：

- 一个用户多个 Agent。
- 一个 Agent 多会话。
- 一个主机多个用户 Agent。

这样不会破坏架构。
