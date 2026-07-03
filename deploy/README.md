# XuanZhi Docker Deployment

This directory contains the portable Docker Compose deployment for XuanZhi. It is intended to run on any host with Docker Engine and Docker Compose v2: an appliance, a Linux server, a cloud VM, Docker Desktop, or a local development machine.

## 1. Quick Start

From the repository root:

```bash
bash deploy/bin/init-env.sh
bash deploy/bin/platform-up.sh --build
bash deploy/bin/platform-status.sh
```

Open:

```text
http://<server-lan-ip>:8080
```

For local-only testing:

```text
http://127.0.0.1:8080
```

## 2. Configuration

The default env file is:

```text
deploy/.env.server
```

Create it with:

```bash
bash deploy/bin/init-env.sh
```

or:

```bash
cp deploy/.env.server.example deploy/.env.server
```

Review these values before production use:

```text
POSTGRES_PASSWORD
XUANZHI_API_TOKEN
XUANZHI_PUBLIC_BASE_URL
XUANZHI_MODEL_BASE_URL
XUANZHI_MODEL_NAME
```

You can override the env file and Compose project name:

```bash
export XUANZHI_ENV_FILE=/path/to/.env.server
export XUANZHI_COMPOSE_PROJECT_NAME=xuanzhi-platform-dev
```

## 3. Services

```text
nginx             public HTTP entry, default port 8080
web               frontend static assets
api               backend, auth, Agent orchestration, Docker runtime
postgres          PostgreSQL database
redis             Redis infrastructure
openclaw-sidecar  baseline Sidecar and Agent image build source
```

Dynamic user Agent containers are created by the API and use the default prefix:

```text
xuanzhi-agent-
```

## 4. Common Commands

Start:

```bash
bash deploy/bin/platform-up.sh
```

Rebuild and start:

```bash
bash deploy/bin/platform-up.sh --build
```

Stop while keeping volumes:

```bash
bash deploy/bin/platform-down.sh
```

Restart:

```bash
bash deploy/bin/platform-restart.sh
```

Status:

```bash
bash deploy/bin/platform-status.sh
```

Logs:

```bash
bash deploy/bin/platform-logs.sh api
bash deploy/bin/platform-logs.sh web
bash deploy/bin/platform-logs.sh openclaw-sidecar
```

Agent containers:

```bash
bash deploy/bin/agent-list.sh
bash deploy/bin/agent-inspect.sh agent_<id>
```

## 5. Smoke Tests

Run all smoke tests:

```bash
bash deploy/bin/smoke-all.sh
```

Run a single smoke test:

```bash
bash deploy/smoke-runtime-sidecar-stream.sh
bash deploy/smoke-host-runtime-api.sh
bash deploy/smoke-openclaw-sidecar-chat.sh
```

Test a remote host:

```bash
XUANZHI_SMOKE_BASE_URL=http://<server-lan-ip>:8080 \
  bash deploy/smoke-openclaw-sidecar-chat.sh
```

## 6. Model Endpoint

The platform expects an OpenAI-compatible endpoint. For a model server running on the Docker host, use:

```text
XUANZHI_MODEL_BASE_URL=http://host.docker.internal:8000/v1
```

For a remote model API:

```text
XUANZHI_MODEL_BASE_URL=https://api.example.com/v1
XUANZHI_MODEL_NAME=<model-name>
XUANZHI_MODEL_API_KEY=<api-key>
```

Do not commit real API keys.

## 7. Data

Important volumes:

```text
<compose-project>_api-data
<compose-project>_postgres-data
<compose-project>_redis-data
<compose-project>_openclaw-sidecar-workspace
xuanzhi-agent-workspace-agent_<agentId>
```

Do not delete volumes unless you have a backup and intend to remove the data.

## 8. Detailed Manual

See:

```text
docs/运行启动与保活手册.md
```
