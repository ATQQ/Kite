import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import chalk from 'chalk';

const AGENTS = ['cursor', 'claude', 'codex', 'workbuddy', 'trae'] as const;
export type ConnectAgent = typeof AGENTS[number];

export function isConnectAgent(value: string): value is ConnectAgent {
  return (AGENTS as readonly string[]).includes(value);
}

function readJson(file: string): Record<string, any> {
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw new Error(`无法解析 MCP 配置：${file}`);
  }
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function mergeMcpServers(file: string, command: string) {
  const json = readJson(file);
  json.mcpServers = json.mcpServers && typeof json.mcpServers === 'object' ? json.mcpServers : {};
  json.mcpServers.kite = { command, args: ['mcp'] };
  writeJson(file, json);
  return file;
}

function mergeCodexToml(file: string, command: string) {
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : '';
  if (/^\s*\[mcp_servers\.kite\]/m.test(current)) return file;
  const block = `\n[mcp_servers.kite]\ncommand = ${JSON.stringify(command)}\nargs = ["mcp"]\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${current.trimEnd()}${current.trim() ? '\n' : ''}${block}`);
  return file;
}

export function connectAgent(agent: ConnectAgent, options: { cwd?: string; scope?: 'project' | 'global'; command?: string }) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const scope = options.scope || 'project';
  const command = options.command || 'kite';
  const home = os.homedir();
  let file = '';
  if (agent === 'cursor') {
    file = mergeMcpServers(scope === 'global' ? path.join(home, '.cursor', 'mcp.json') : path.join(cwd, '.cursor', 'mcp.json'), command);
  } else if (agent === 'claude') {
    file = mergeMcpServers(scope === 'global' ? path.join(home, '.claude.json') : path.join(cwd, '.mcp.json'), command);
  } else if (agent === 'codex') {
    file = mergeCodexToml(path.join(home, '.codex', 'config.toml'), command);
  } else if (agent === 'trae') {
    file = mergeMcpServers(scope === 'global' ? path.join(home, '.trae', 'mcp.json') : path.join(cwd, '.trae', 'mcp.json'), command);
  } else {
    file = mergeMcpServers(scope === 'global' ? path.join(home, '.workbuddy', 'mcp.json') : path.join(cwd, '.workbuddy', 'mcp.json'), command);
  }
  console.log(chalk.green(`MCP 已接入 ${agent}`));
  console.log(chalk.gray(`  ${file}`));
  console.log(chalk.gray('  Token 由本机密钥环提供，不会写入该配置。'));
  return file;
}

export function skillManual() {
  return `---
name: kite-workspace
description: 通过 Kite MCP 记录任务、领取任务并回写进度。有 git remote 时自动对齐项目，没有 git 时记为无关联任务。
---

# Kite Workspace

优先使用 Kite MCP 工具，而不是手写 HTTP。

- 随口记下灵感：\`task_create\`。当前目录有 origin 时会按仓库对齐项目；没有 git 时任务无项目关联。
- 取活：\`task_inbox\`，再 \`task_claim\`。
- 回报进度：\`task_update\`。做完或交还：\`task_release\`。
- 看面板：\`workspace_board\`。
- 不要把 Token 写进仓库。Token 在本机密钥环，由 \`kite mcp\` 读取。
`;
}

export function installSkill(agent: ConnectAgent, scope: 'project' | 'global', cwd = process.cwd()) {
  const body = skillManual();
  if (scope === 'project') {
    const file = path.join(path.resolve(cwd), 'AGENTS.md');
    console.log(chalk.green(`项目手册已更新 ${file}`));
    return file;
  }
  const home = os.homedir();
  const targets = [path.join(getAgentSkillDir(agent, home), 'kite-workspace', 'SKILL.md')];
  targets.push(path.join(home, '.kite', 'skills', 'kite-workspace', 'SKILL.md'));
  for (const file of targets) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    console.log(chalk.green(`全局手册已安装 ${file}`));
  }
  return targets[0];
}

function getAgentSkillDir(agent: ConnectAgent, home: string) {
  if (agent === 'cursor') return path.join(home, '.cursor', 'skills');
  if (agent === 'claude') return path.join(home, '.claude', 'skills');
  if (agent === 'codex') return path.join(home, '.codex', 'skills');
  if (agent === 'trae') return path.join(home, '.trae', 'skills');
  return path.join(home, '.workbuddy', 'skills');
}
