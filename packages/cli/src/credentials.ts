import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { getKiteHome, readGlobalConfig, writeGlobalConfig } from './home.js';

const require = createRequire(import.meta.url);
const SERVICE = 'kitecd';
let warned = false;

type SecretAccount = string;

function credentialsPath() {
  return path.join(getKiteHome(), 'credentials.json');
}

function warnFallback() {
  if (warned) return;
  warned = true;
  console.error('[kite] Token 写入本机 credentials.json（权限 0600）。未使用系统密钥环。');
}

function readFileStore(): Record<string, string> {
  const file = credentialsPath();
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeFileStore(data: Record<string, string>) {
  const file = credentialsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* windows */ }
}

function fileGet(account: SecretAccount) {
  return readFileStore()[account] || null;
}

function fileSet(account: SecretAccount, secret: string) {
  warnFallback();
  const data = readFileStore();
  data[account] = secret;
  writeFileStore(data);
}

function fileDelete(account: SecretAccount) {
  const data = readFileStore();
  delete data[account];
  writeFileStore(data);
}

function loadKeyring(): { Entry: new (service: string, account: string) => { getPassword(): string; setPassword(secret: string): void; deletePassword(): void } } | null {
  try {
    return require('@napi-rs/keyring');
  } catch {
    return null;
  }
}

function useFileStore() {
  return process.env.KITE_CREDENTIALS_FALLBACK === '1';
}

function requireStore() {
  if (useFileStore()) return 'file' as const;
  if (loadKeyring()) return 'os' as const;
  throw new Error('系统密钥环不可用。macOS 使用 Keychain，Windows 使用 Credential Manager。安装 @napi-rs/keyring 后重试；开发环境可设置 KITE_CREDENTIALS_FALLBACK=1。');
}

function osGet(account: SecretAccount) {
  const keyring = loadKeyring();
  if (!keyring) return null;
  try {
    return new keyring.Entry(SERVICE, account).getPassword() || null;
  } catch {
    return null;
  }
}

function osSet(account: SecretAccount, secret: string) {
  const keyring = loadKeyring();
  if (!keyring) throw new Error('系统密钥环不可用');
  new keyring.Entry(SERVICE, account).setPassword(secret);
}

function osDelete(account: SecretAccount) {
  const keyring = loadKeyring();
  if (!keyring) return;
  try { new keyring.Entry(SERVICE, account).deletePassword(); } catch { /* missing */ }
}

function legacyValue(account: SecretAccount): string | null {
  const config = readGlobalConfig();
  if (account === 'admin') return config.token || null;
  if (account.startsWith('workspace:')) return config.workspaceToken?.[account.slice('workspace:'.length)] || null;
  if (account.startsWith('project:')) return config.projectToken?.[account.slice('project:'.length)] || null;
  return null;
}

function clearLegacy(account: SecretAccount) {
  const config = readGlobalConfig();
  if (account === 'admin') delete config.token;
  else if (account.startsWith('workspace:')) {
    const id = account.slice('workspace:'.length);
    if (config.workspaceToken) delete config.workspaceToken[id];
  } else if (account.startsWith('project:')) {
    const id = account.slice('project:'.length);
    if (config.projectToken) delete config.projectToken[id];
  }
  writeGlobalConfig(config);
}

export function getSecret(account: SecretAccount): string | null {
  const store = requireStore();
  const current = store === 'file' ? fileGet(account) : osGet(account);
  if (current) return current;
  const legacy = legacyValue(account);
  if (!legacy) return null;
  if (store === 'file') fileSet(account, legacy);
  else osSet(account, legacy);
  clearLegacy(account);
  return legacy;
}

export function setSecret(account: SecretAccount, secret: string) {
  const store = requireStore();
  if (store === 'file') fileSet(account, secret);
  else osSet(account, secret);
  clearLegacy(account);
}

export function deleteSecret(account: SecretAccount) {
  const store = requireStore();
  if (store === 'file') fileDelete(account);
  else osDelete(account);
  clearLegacy(account);
}

export function workspaceAccount(workspaceId: string) {
  return `workspace:${workspaceId}`;
}

export function projectAccount(projectKey: string) {
  return `project:${projectKey}`;
}
