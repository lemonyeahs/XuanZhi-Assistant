# XuanZhi Docker Deployment

This directory contains the portable Docker Compose deployment for XuanZhi. The platform stack runs nginx, web, api, postgres, and redis. User Agent runtime containers are created dynamically by the API.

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

Current runtime defaults:

```text
XUANZHI_RUNTIME_CONTAINERS=true
XUANZHI_RUNTIME_DEFAULT=sidecar
XUANZHI_AGENT_PROVISION_ON_REGISTER=true
XUANZHI_AGENT_START_ON_REGISTER=true
XUANZHI_AGENT_SIDECAR_URL=
```

`XUANZHI_AGENT_SIDECAR_URL` should stay empty for the current architecture. Each Agent gets its own sidecar URL when the API creates the Agent container.

## 3. Services

```text
nginx     public HTTP entry, default port 8080
web       frontend static assets
api       backend, auth, Agent orchestration, Docker runtime
postgres  PostgreSQL database
redis     Redis infrastructure
```

Dynamic user Agent containers are created by the API and use the default prefix:

```text
xuanzhi-agent-
```

Each Agent container owns its sidecar and workspace volume:

```text
xuanzhi-agent-agent_<id> -> http://xuanzhi-agent-agent_<id>:8787
xuanzhi-agent-workspace-agent_<id>
```

There is no shared sidecar in the current deployment line. Do not start `openclaw-sidecar` or `dev-sidecar` as a current baseline.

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
```

Agent containers:

```bash
bash deploy/bin/agent-list.sh
bash deploy/bin/agent-inspect.sh agent_<id>
```

Build the Agent runtime image after changing `templates/agents/openclaw/**`
or `capabilities/**`:

```bash
bash deploy/bin/agent-image-build.sh
```

Rebuild existing per-Agent containers with the new image while keeping each
Agent workspace volume:

```bash
bash deploy/bin/agent-rebuild.sh --all
```

`platform-up.sh --build` only rebuilds the platform Compose services
(`web` and `api`). It does not rebuild `xuanzhi/agent-openclaw` and does not
replace existing `xuanzhi-agent-*` containers.

## 5. Smoke Tests

Run all platform smoke tests:

```bash
bash deploy/bin/smoke-all.sh
```

Runtime smoke tests should target a real per-Agent container created by the API, or a disposable manually created Agent test container with its own volume. Do not use a shared sidecar container as the smoke target.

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
xuanzhi-agent-workspace-agent_<agentId>
```

Do not delete volumes unless you have a backup and intend to remove the data.

## 8. Current Architecture Rule

The current deployment line is:

```text
one Agent = one Docker container = one sidecar = one workspace volume
```

OpenClaw is an Agent template inside this rule. It is not the platform center.
