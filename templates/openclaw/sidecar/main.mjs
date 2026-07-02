import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const host = process.env.SIDECAR_HOST ?? '0.0.0.0';
const port = Number(process.env.SIDECAR_PORT ?? 8787);
const workspace = process.env.WORKSPACE ?? '/workspace';
const gatewayUrl = `ws://${process.env.OPENCLAW_GATEWAY_HOST ?? '127.0.0.1'}:${process.env.OPENCLAW_GATEWAY_PORT ?? '18789'}`;

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  if (chunks.length === 0) {
    return {};
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function runOpenClawAgent(message, options = {}) {
  return new Promise((resolve) => {
    const agentId = options.agentId || process.env.OPENCLAW_AGENT_ID || 'main';
    const sessionKey = options.sessionKey || process.env.OPENCLAW_SESSION_KEY || `agent:${agentId}:xuanzhi-sidecar`;
    const args = [
      'agent',
      '--agent',
      agentId,
      '--session-key',
      sessionKey,
      '--message',
      message,
      '--json',
    ];
    const child = spawn('openclaw', args, {
      env: {
        ...process.env,
        OPENCLAW_STATE_DIR: process.env.OPENCLAW_STATE_DIR ?? `${workspace}/.openclaw`,
        OPENCLAW_CONFIG_PATH: process.env.OPENCLAW_CONFIG_PATH ?? `${workspace}/config/openclaw.json`,
      },
      cwd: workspace,
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

function extractOpenClawText(stdout) {
  const raw = stdout.trim();
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    const payloadText = parsed?.result?.payloads
      ?.map((payload) => payload?.text)
      .filter((text) => typeof text === 'string' && text.trim())
      .join('\n')
      .trim();
    if (payloadText) return payloadText;
    if (typeof parsed?.result?.finalAssistantVisibleText === 'string') {
      return parsed.result.finalAssistantVisibleText.trim();
    }
    if (typeof parsed?.finalAssistantVisibleText === 'string') {
      return parsed.finalAssistantVisibleText.trim();
    }
  } catch {
    return raw;
  }
  return raw;
}

async function handle(req, res) {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      runtimeType: 'openclaw',
      sidecarProtocolVersion: 1,
      workspace,
      gatewayUrl,
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/agent/status') {
    let manifest = null;
    try {
      manifest = JSON.parse(await readFile('/app/agent.json', 'utf8'));
    } catch {
      manifest = null;
    }
    sendJson(res, 200, {
      ok: true,
      runtimeType: 'openclaw',
      gatewayUrl,
      modelProvider: process.env.MODEL_PROVIDER ?? 'vllm',
      model: process.env.MODEL_NAME ?? null,
      manifest,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/agent/chat') {
    const body = await readJson(req);
    const message = typeof body.message === 'string'
      ? body.message
      : Array.isArray(body.messages)
        ? body.messages.map((item) => item?.content).filter(Boolean).join('\n')
        : '';

    if (!message.trim()) {
      sendJson(res, 400, { ok: false, error: 'message is required' });
      return;
    }

    const requestedAgentId = typeof body.agentId === 'string' && body.agentId.trim()
      ? body.agentId.trim()
      : undefined;
    const agentId = requestedAgentId && !requestedAgentId.startsWith('agent_')
      ? requestedAgentId
      : undefined;
    const requestedSessionKey = typeof body.sessionKey === 'string' && body.sessionKey.trim()
      ? body.sessionKey.trim()
      : undefined;
    const sessionKey = requestedSessionKey?.startsWith('agent:')
      ? requestedSessionKey
      : undefined;

    const result = await runOpenClawAgent(message, { agentId, sessionKey });
    sendJson(res, result.code === 0 ? 200 : 502, {
      ok: result.code === 0,
      runtimeType: 'openclaw',
      content: extractOpenClawText(result.stdout),
      output: extractOpenClawText(result.stdout),
      rawOutput: result.stdout.trim(),
      stderr: result.stderr.trim(),
      exitCode: result.code,
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'not found' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    sendJson(res, 500, {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  });
});

server.listen(port, host, () => {
  console.log(`Xuanzhi OpenClaw sidecar listening on http://${host}:${port}`);
});
