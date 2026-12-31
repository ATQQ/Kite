import chalk from 'chalk';
import { getSecret } from './credentials.js';
import { readGlobalConfig } from './home.js';

type Options = Record<string, any>;

function auth(options: Options) {
  const config = readGlobalConfig();
  const serverUrl = options.server || process.env.KITE_SERVER_URL || config.serverUrl;
  const token = options.token || process.env.KITE_TOKEN || getSecret('admin');
  if (!serverUrl) throw new Error('缺少 serverUrl。先执行 kite config:set serverUrl <url> --global');
  if (!token) throw new Error('缺少 Admin Token。先在平台创建后执行 kite auth set --token <ADMIN_TOKEN>');
  return { serverUrl: serverUrl.replace(/\/$/, ''), token };
}

async function request(options: Options, suffix: string, init: RequestInit = {}) {
  const { serverUrl, token } = auth(options);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
  };
  let res: Response;
  try {
    res = await fetch(`${serverUrl}${suffix}`, { ...init, headers });
  } catch (err: any) {
    throw new Error(`无法连接 Kite 服务 (${serverUrl})：${err?.message || 'network error'}。请确认服务已启动或更新 \`kite config:set serverUrl <url> --global\``);
  }
  const text = await res.text();
  let data: any = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = { error: text }; }
  }
  if (res.status === 401) {
    throw new Error('Admin Token 校验失败（401）。请用 `kite serve` 输出的 Admin Token 执行 `kite auth set --token <ADMIN_TOKEN>`，或通过 `--token` 指定。');
  }
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

function printProject(project: any) {
  console.log(chalk.bold(project.name) + chalk.gray(`  ${project.id}`));
  console.log(chalk.gray(`  path: ${project.deployPath}`));
  if (project.repoKey) console.log(chalk.gray(`  repo: ${project.repoKey}`));
  if (project.description) console.log(chalk.gray(`  ${project.description}`));
  if (project.env) console.log(chalk.gray(`  env: ${project.env}`));
}

export async function projectCommand(action: string, id: string | undefined, options: Options) {
  if (action === 'list') {
    const rows = await request(options, '/api/projects');
    if (options.json) return process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    for (const project of rows) printProject(project);
    return;
  }
  if (action === 'show' && id) {
    const project = await request(options, `/api/projects/${encodeURIComponent(id)}`);
    if (options.json) return process.stdout.write(`${JSON.stringify(project, null, 2)}\n`);
    printProject(project);
    return;
  }
  if (action === 'update' && id) {
    const body: Record<string, unknown> = {};
    if (options.name !== undefined) body.name = options.name;
    if (options.description !== undefined) body.description = options.description;
    if (options.deployPath !== undefined) body.deployPath = options.deployPath;
    if (options.env !== undefined) body.env = options.env;
    if (options.preDeploy !== undefined) body.preDeployScript = options.preDeploy;
    if (options.postDeploy !== undefined) body.postDeployScript = options.postDeploy;
    if (options.cleanMode !== undefined) body.cleanMode = options.cleanMode;
    if (options.protectPaths !== undefined) {
      body.protectPaths = String(options.protectPaths).split(',').map((item) => item.trim()).filter(Boolean);
    }
    if (Object.keys(body).length === 0) throw new Error('请至少提供一个要修改的字段');
    const row = await request(options, `/api/projects/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    if (options.json) return process.stdout.write(`${JSON.stringify(row, null, 2)}\n`);
    console.log(chalk.green(`已更新 ${id}`));
    return;
  }
  throw new Error('Usage: kite project <list|show|update> [id]');
}
