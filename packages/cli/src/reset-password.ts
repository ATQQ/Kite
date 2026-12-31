import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import chalk from 'chalk';
import {
  getKiteHome,
  randomToken,
  readEnvFileValue,
  readServeState,
  writeEnvFileValue,
  type KiteServeState,
} from './home.js';
import { isWeakAdminToken } from './serve.js';

export interface ResetPasswordOptions {
  random?: boolean;
  password?: string;
  envFile?: string;
  cwd?: string;
  probeServer?: boolean;
}

export interface ResetPasswordResult {
  token: string;
  envFile: string;
  source: 'flag' | 'cwd' | 'serve-state' | 'cwd-new';
  weakWarning?: string;
  serverReachable: boolean;
  serverUrl?: string;
  legacyDbDetected: boolean;
}

export function resolveAdminEnvFile(options: { envFile?: string; cwd?: string } = {}): {
  envFile: string;
  source: 'flag' | 'cwd' | 'serve-state' | 'cwd-new';
  serveState: KiteServeState | null;
} {
  const cwd = path.resolve(options.cwd || process.cwd());
  const serveState = readServeState();

  if (options.envFile) {
    return {
      envFile: path.resolve(cwd, options.envFile),
      source: 'flag',
      serveState,
    };
  }

  const cwdEnv = path.join(cwd, '.env.local');
  if (readEnvFileValue(cwdEnv, 'ADMIN_TOKEN')) {
    return { envFile: cwdEnv, source: 'cwd', serveState };
  }

  if (serveState?.envFile && fs.existsSync(path.dirname(serveState.envFile))) {
    return { envFile: path.resolve(serveState.envFile), source: 'serve-state', serveState };
  }

  return { envFile: cwdEnv, source: 'cwd-new', serveState };
}

function hasLegacyDbAdminToken(): boolean {
  const legacyPath = path.join(getKiteHome(), 'kite.db.json');
  if (!fs.existsSync(legacyPath)) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(legacyPath, 'utf-8'));
    return Boolean(parsed && typeof parsed === 'object' && typeof parsed.adminToken === 'string' && parsed.adminToken.trim());
  } catch {
    return false;
  }
}

function buildServeHealthUrl(state: KiteServeState): string {
  const rawHost = state.host === '0.0.0.0' || state.host === '::' ? '127.0.0.1' : state.host;
  const hostPart = rawHost.includes(':') ? `[${rawHost}]` : rawHost;
  const base = state.base || '';
  return `http://${hostPart}:${state.port}${base}/api/health`;
}

function buildServeAccessUrl(state: KiteServeState): string {
  const rawHost = state.host === '0.0.0.0' || state.host === '::' ? '127.0.0.1' : state.host;
  const hostPart = rawHost.includes(':') ? `[${rawHost}]` : rawHost;
  return `http://${hostPart}:${state.port}${state.base || ''}`;
}

async function probeHealth(url: string, timeoutMs = 1500): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function askAdminTokenInteractive(): Promise<string> {
  if (!process.stdin.isTTY) {
    return randomToken('admin');
  }

  const rl = readline.createInterface({ input, output });
  try {
    const mode = (await rl.question('Reset admin password with random token or manual input? (random/manual) '))
      .trim()
      .toLowerCase();
    if (mode === 'manual') {
      const manualToken = (await rl.question('Enter new admin password/token: ')).trim();
      if (!manualToken) {
        throw new Error('Admin password/token cannot be empty.');
      }
      return manualToken;
    }
    return randomToken('admin');
  } finally {
    rl.close();
  }
}

function canonicalPath(filePath: string): string {
  const abs = path.resolve(filePath);
  try {
    return fs.realpathSync(abs);
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs));
    } catch {
      return abs;
    }
  }
}

export async function runResetPassword(options: ResetPasswordOptions = {}): Promise<ResetPasswordResult> {
  const nextToken = options.password !== undefined
    ? String(options.password).trim()
    : options.random
      ? randomToken('admin')
      : await askAdminTokenInteractive();

  if (!nextToken) {
    throw new Error('Admin password/token cannot be empty.');
  }
  if (/[\r\n]/.test(nextToken)) {
    throw new Error('Admin password/token cannot contain newline characters.');
  }

  const { envFile, source, serveState } = resolveAdminEnvFile({
    envFile: options.envFile,
    cwd: options.cwd,
  });

  try {
    writeEnvFileValue(envFile, 'ADMIN_TOKEN', nextToken);
  } catch (err: any) {
    const code = err?.code;
    if (code === 'EACCES' || code === 'EPERM') {
      throw new Error(`无权写入 ${envFile}（${code}），请检查文件权限后重试。`);
    }
    throw err;
  }

  const weakCheck = isWeakAdminToken(nextToken);
  const weakWarning = weakCheck.weak
    ? `当前新 ADMIN_TOKEN 强度不足（${weakCheck.reason}），建议使用 \`kite reset-password --random\` 生成更强随机 Token。`
    : undefined;

  const sameEnvAsServe = Boolean(serveState?.envFile && canonicalPath(serveState.envFile) === canonicalPath(envFile));
  const shouldProbe = options.probeServer !== false && sameEnvAsServe && Boolean(serveState);
  const serverUrl = sameEnvAsServe && serveState ? buildServeAccessUrl(serveState) : undefined;
  const serverReachable = shouldProbe && serveState
    ? await probeHealth(buildServeHealthUrl(serveState))
    : false;

  const legacyDbDetected = hasLegacyDbAdminToken();

  return {
    token: nextToken,
    envFile,
    source,
    weakWarning,
    serverReachable,
    serverUrl,
    legacyDbDetected,
  };
}

export function printResetPasswordResult(result: ResetPasswordResult) {
  console.log(chalk.green('ADMIN_TOKEN has been updated.'));
  console.log(chalk.gray(`  Env file:        ${result.envFile}`));
  console.log(chalk.yellow(`  New ADMIN_TOKEN: ${result.token}`));
  if (result.weakWarning) {
    console.log(chalk.yellow(`  [warn] ${result.weakWarning}`));
  }
  if (result.serverReachable) {
    console.log(chalk.green(`  Live server:     running${result.serverUrl ? ` (${result.serverUrl})` : ''} — new token takes effect immediately on the next request (no restart required).`));
  } else {
    console.log(chalk.gray('  Effective:       running `kite serve` instances using this .env.local reload ADMIN_TOKEN automatically; if the server is stopped, it takes effect on next `kite serve`.'));
  }
  console.log(chalk.gray('  CLI keychain:    if you use `kite doctor` / `kite list` locally, sync via `kite auth set --token <NEW_TOKEN>`.'));
  if (result.legacyDbDetected) {
    console.log(chalk.gray(`  Legacy notice:   ${path.join(getKiteHome(), 'kite.db.json')} still contains a legacy adminToken; it is deprecated and left untouched. Current server reads ADMIN_TOKEN from .env.local.`));
  }
}
