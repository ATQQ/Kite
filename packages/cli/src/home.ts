import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { migrateConfigSecrets } from './credentials.js';

export interface KiteGlobalConfig {
  serverUrl?: string;
  token?: string;
  projectToken?: Record<string, string>;
  workspaceToken?: Record<string, string>;
  telemetry?: boolean;
  telemetryInstanceId?: string;
  telemetryEndpoint?: string;
}

export interface KiteLocalEnv {
  ADMIN_TOKEN?: string;
  KITE_SERVER_URL?: string;
  KITE_TOKEN?: string;
  KITE_DEPLOY_TOKEN?: string;
  KITE_WORKSPACE_ID?: string;
  KITE_WORKSPACE_TOKEN?: string;
  KITE_AGENT?: string;
  KITE_PROJECT_ID?: string;
  KITE_OUTPUT_DIR?: string;
  KITE_PRE_DEPLOY?: string;
  KITE_POST_DEPLOY?: string;
  KITE_DEPLOY_COMMAND?: string;
  KITE_POST_DEPLOY_ASYNC?: string;
}

export function getKiteHome() {
  return process.env.KITE_HOME || path.join(os.homedir(), '.kite');
}

export function ensureKiteHome() {
  const home = getKiteHome();
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(home, 'deployments'), { recursive: true });
  fs.mkdirSync(path.join(home, 'tmp'), { recursive: true });
  return home;
}

export function getConfigPath() {
  return path.join(ensureKiteHome(), 'config.json');
}

export function maskToken(token?: string | null): string {
  if (!token) return '(not set)';
  if (token.length <= 8) return '****';
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

export function readGlobalConfig(): KiteGlobalConfig {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) return {};
  return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
}

function hasPersistedSecrets(config: KiteGlobalConfig) {
  return Boolean(
    config.token
    || (config.projectToken && Object.keys(config.projectToken).length > 0)
    || (config.workspaceToken && Object.keys(config.workspaceToken).length > 0),
  );
}

function withoutFileSecrets(config: KiteGlobalConfig): KiteGlobalConfig {
  try {
    return migrateConfigSecrets(config);
  } catch (error) {
    if (hasPersistedSecrets(config)) throw error;
    const next = { ...config };
    delete next.token;
    delete next.projectToken;
    delete next.workspaceToken;
    return next;
  }
}

export function writeGlobalConfig(config: KiteGlobalConfig) {
  fs.writeFileSync(getConfigPath(), `${JSON.stringify(withoutFileSecrets(config), null, 2)}\n`);
}

export function setGlobalConfig(key: 'serverUrl', value: string) {
  const config = readGlobalConfig();
  config[key] = value;
  writeGlobalConfig(config);
}

export function randomToken(prefix: string) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
}

export function readLocalEnv(cwd = process.cwd()): KiteLocalEnv {
  const envPath = path.join(cwd, '.env.local');
  if (!fs.existsSync(envPath)) return {};

  const env: Record<string, string> = {};
  for (const line of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const separatorIndex = trimmed.indexOf('=');
    if (separatorIndex < 0) continue;

    const key = trimmed.slice(0, separatorIndex).trim();
    const rawValue = trimmed.slice(separatorIndex + 1).trim();
    env[key] = rawValue.replace(/^['"]|['"]$/g, '');
  }

  return env as KiteLocalEnv;
}

export interface ResolvedProjectConfig {
  env: string | undefined;        // undefined = default (kite.config.json)
  config: Record<string, any>;
  configPath: string;
}

/**
 * Scan cwd for kite.config*.json files.
 * Returns array sorted: default first, then alphabetical by env name.
 */
export function listProjectEnvs(cwd = process.cwd()): ResolvedProjectConfig[] {
  const files = fs.readdirSync(cwd).filter(f => /^kite\.config(\.[a-zA-Z0-9_-]+)?\.json$/.test(f));
  const results: ResolvedProjectConfig[] = [];
  for (const file of files.sort()) {
    const match = file.match(/^kite\.config(?:\.([a-zA-Z0-9_-]+))?\.json$/);
    if (!match) continue;
    const env = match[1]; // undefined for kite.config.json
    const configPath = path.join(cwd, file);
    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    results.push({ env, config, configPath });
  }
  // default (no env) first, then alphabetical
  return results.sort((a, b) => {
    if (!a.env && b.env) return -1;
    if (a.env && !b.env) return 1;
    return (a.env || '').localeCompare(b.env || '');
  });
}

/**
 * Resolve a single project config by env name.
 * If env is undefined, returns the default config (kite.config.json).
 */
export function resolveProjectConfig(env?: string, cwd = process.cwd()): ResolvedProjectConfig | null {
  const all = listProjectEnvs(cwd);
  if (all.length === 0) return null;
  if (env === undefined) {
    return all.find(e => e.env === undefined) || null;
  }
  return all.find(e => e.env === env) || null;
}

/**
 * Build the token lookup key for projectToken storage.
 * With env: "projectId:env", without env: "projectId"
 */
export function envTokenKey(projectId: string, env?: string): string {
  return env ? `${projectId}:${env}` : projectId;
}

export interface KiteServeState {
  cwd: string;
  envFile: string;
  host: string;
  port: number;
  base?: string;
  mode: 'foreground' | 'pm2';
  pid?: number;
  updatedAt: string;
}

export function getServeStatePath() {
  return path.join(ensureKiteHome(), 'serve-state.json');
}

export function readServeState(): KiteServeState | null {
  const filePath = path.join(getKiteHome(), 'serve-state.json');
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || typeof parsed.envFile !== 'string') return null;
    return parsed as KiteServeState;
  } catch {
    return null;
  }
}

export function writeServeState(state: KiteServeState) {
  fs.writeFileSync(getServeStatePath(), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

export function clearServeState(matchPid?: number) {
  const filePath = path.join(getKiteHome(), 'serve-state.json');
  if (!fs.existsSync(filePath)) return;
  if (matchPid !== undefined) {
    const current = readServeState();
    if (current && current.pid !== undefined && current.pid !== matchPid) return;
  }
  try { fs.rmSync(filePath, { force: true }); } catch { /* ignore */ }
}

export function readEnvFileValue(envPath: string, key: string): string | null {
  if (!fs.existsSync(envPath)) return null;
  const pattern = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=(.*)$`);
  let found: string | null = null;
  for (const line of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = line.match(pattern);
    if (!match) continue;
    const raw = match[1].trim();
    if (
      (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2)
      || (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
    ) {
      found = raw.slice(1, -1);
    } else {
      found = raw;
    }
  }
  return found && found.length > 0 ? found : null;
}

export function writeEnvFileValue(envPath: string, key: string, value: string) {
  if (/[\r\n]/.test(value)) {
    throw new Error(`${key} cannot contain newline characters.`);
  }
  const existed = fs.existsSync(envPath);
  const rawLines = existed ? fs.readFileSync(envPath, 'utf-8').split(/\r?\n/) : [];
  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop();

  const pattern = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
  let found = false;
  const nextLines: string[] = [];
  for (const line of rawLines) {
    if (pattern.test(line)) {
      if (!found) {
        nextLines.push(`${key}=${value}`);
        found = true;
      }
      continue;
    }
    nextLines.push(line);
  }
  if (!found) nextLines.push(`${key}=${value}`);

  fs.mkdirSync(path.dirname(envPath), { recursive: true });
  fs.writeFileSync(envPath, `${nextLines.join('\n')}\n`, existed ? undefined : { mode: 0o600 });
  if (!existed) {
    try { fs.chmodSync(envPath, 0o600); } catch { /* windows */ }
  }
}

export function writeLocalEnvValue(key: keyof KiteLocalEnv, value: string, cwd = process.cwd()) {
  writeEnvFileValue(path.join(cwd, '.env.local'), key, value);
}
