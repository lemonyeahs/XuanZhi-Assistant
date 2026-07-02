import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const accountFile = process.env.XUANZHI_ACCOUNT_FILE || '/data/.xuanzhi/accounts.json';
const agentFile = process.env.XUANZHI_AGENT_FILE || '/data/.xuanzhi/agents.json';

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

if (existsSync(accountFile)) {
  const accounts = readJson(accountFile);
  const before = accounts.users?.length ?? 0;
  accounts.users = (accounts.users ?? []).filter((user) => !String(user.username ?? '').startsWith('smoke-'));
  writeJson(accountFile, accounts);
  console.log(`accounts: removed ${before - accounts.users.length} smoke user(s)`);
}

if (existsSync(agentFile)) {
  const agents = readJson(agentFile);
  const before = agents.agents?.length ?? 0;
  agents.agents = (agents.agents ?? []).filter((agent) => {
    const name = String(agent.name ?? '');
    const profileName = String(agent.profile?.agentName ?? '');
    const userName = String(agent.profile?.identity?.displayName ?? '');
    return !name.startsWith('smoke-') && !profileName.startsWith('Smoke ') && userName !== 'Smoke Test User';
  });
  writeJson(agentFile, agents);
  console.log(`agents: removed ${before - agents.agents.length} smoke agent(s)`);
}
