# OpenClaw 官方 Docker 镜像接入

本目录用于在不触碰宿主机现有 OpenClaw 服务的前提下，启动一个独立的 OpenClaw Gateway 测试容器。

## 镜像选择

优先使用官方 GHCR 镜像：

```text
ghcr.io/openclaw/openclaw:2026.6.10
```

如果 GHCR 拉取困难，可以改为 Docker Hub：

```text
openclaw/openclaw:2026.6.10
```

## 启动测试

默认把容器内 `18789` 映射到宿主机 `18790`，避免影响宿主机已有 `openclaw-gateway.service`。

```bash
cd deploy/openclaw-official
docker compose -f docker-compose.openclaw.yml up -d
```

检查：

```bash
docker logs -f xuanzhi-openclaw-gateway-test
curl http://127.0.0.1:18790/healthz
```

停止：

```bash
docker compose -f docker-compose.openclaw.yml down
```

## 连接玄知 API

如果玄知 API 也跑在 Docker 里：

```text
OPENCLAW_WS_URL=ws://openclaw-gateway:18789
```

如果玄知 API 暂时跑在宿主机：

```text
OPENCLAW_WS_URL=ws://127.0.0.1:18790
```

## 生产注意

- 生产环境不要长期使用 `latest`，应固定版本号。
- 不要把测试 Volume 直接当成宿主机现有 `.openclaw` 的替身。
- 后续平台化时，OpenClaw 官方镜像应被包在 `RuntimeAdapter` / `Sidecar` 后面，避免平台核心直接依赖 OpenClaw 专有协议。

