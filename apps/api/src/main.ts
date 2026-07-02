import { buildApp } from './app.js';
import { loadConfig, loadRuntimeEnv } from './config/env.js';
import { getOpenClawClient } from './agents/openclawClient.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';

// Load config and configure the OpenClaw client before starting
const config = loadConfig(loadRuntimeEnv());
getOpenClawClient().configure({
  wsUrl: config.openclaw.wsUrl,
  password: config.openclaw.password,
  requestTimeoutMs: config.openclaw.requestTimeoutMs,
  deviceIdentityPath: config.openclaw.deviceIdentityPath,
  clientId: config.openclaw.clientId,
  clientMode: config.openclaw.clientMode,
  scopes: config.openclaw.scopes,
});

// Start the legacy OpenClaw Gateway connection only when enabled. Sidecar
// runtimes do not need the platform API to keep a host Gateway connection open.
if (config.openclaw.autoStart) {
  getOpenClawClient().start();
}

const app = buildApp(config);

await app.listen({ host, port });
console.log(`Xuanzhi API listening on http://${host}:${port}`);
