# OpenClaw 标准容器原型

这个目录用于验证“把 OpenClaw 作为 Agent Runtime 模板容器”的可行性。

## 目标

- 固化 OpenClaw CLI 与 Gateway 启动方式。
- 将 OpenClaw 状态目录挂载为持久 Volume。
- 对平台暴露稳定的 Gateway 端口。
- 后续再加入玄知 Sidecar，把 OpenClaw Gateway 包装成统一 Runtime 协议。

## 构建

```bash
docker build \
  -t xuanzhi/openclaw-runtime:2026.5.22 \
  --build-arg OPENCLAW_VERSION=2026.5.22 \
  deploy/openclaw-container
```

如果服务器无法访问 npm registry，可以先在有网络的机器构建，再用 `docker save` / `docker load` 导入服务器。

## 离线包装已有 OpenClaw 包

如果服务器已经安装了 OpenClaw，但访问 npm registry 不稳定，可以复制已有 npm 包作为构建上下文：

```bash
mkdir -p /tmp/xuanzhi-openclaw-image
cp -r deploy/openclaw-container/* /tmp/xuanzhi-openclaw-image/
cp -r /usr/lib/node_modules/openclaw /tmp/xuanzhi-openclaw-image/openclaw

docker build \
  -f /tmp/xuanzhi-openclaw-image/Dockerfile.local-package \
  -t xuanzhi/openclaw-runtime:2026.5.22-local \
  /tmp/xuanzhi-openclaw-image
```

这个方式适合当前服务器，因为已有 OpenClaw 包约 1GB，且 Docker Hub / npm 拉取可能不稳定。

## 运行测试

```bash
docker volume create xuanzhi-openclaw-home
docker volume create xuanzhi-openclaw-workspace

docker run -d \
  --name xuanzhi-openclaw-runtime-test \
  -p 18790:18789 \
  -v xuanzhi-openclaw-home:/workspace/.openclaw \
  -v xuanzhi-openclaw-workspace:/workspace/workspace \
  xuanzhi/openclaw-runtime:2026.5.22
```

检查：

```bash
docker logs -f xuanzhi-openclaw-runtime-test
```

## 生产化前必须补齐

- 加入玄知 Sidecar，而不是让平台核心直接理解 OpenClaw 协议。
- 以容器名和 Docker 内网访问 Sidecar，不给每个 Agent 容器映射宿主端口。
- 加入健康检查、日志约定、资源限制和升级回滚策略。
- 明确 OpenClaw 状态目录、workspace、skills、memory 的备份规则。
