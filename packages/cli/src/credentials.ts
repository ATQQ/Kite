import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createRequire } from 'node:module';
import { ensureKiteHome, getKiteHome, readGlobalConfig, writeGlobalConfig } from './home.js';

const require = createRequire(import.meta.url);
const SERVICE = 'kitecd';
const BUNDLE_ACCOUNT = 'bundle';
const SECURITY = '/usr/bin/security';
const SWIFT = '/usr/bin/swift';
const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 5_000;
let warned = false;
let legacyMigrationWarned = false;

type SecretAccount = string;

export type SecurityLookupResult =
  | { status: 'ok'; value: string }
  | { status: 'not_found' }
  | { status: 'error'; reason: string };

const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms: number) {
  Atomics.wait(sleepBuffer, 0, 0, ms);
}

function withMacKeychainLock<T>(fn: () => T): T {
  const lockDir = path.join(ensureKiteHome(), 'tmp');
  fs.mkdirSync(lockDir, { recursive: true });
  const lockPath = path.join(lockDir, 'keychain.lock');
  const deadline = Date.now() + LOCK_WAIT_MS;

  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, `${process.pid}\n`);
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (error: any) {
      if (error?.code !== 'EEXIST') throw error;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          fs.rmSync(lockPath, { force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error('系统钥匙串正被另一个 Kite 进程占用，请稍后重试。');
      }
      sleepSync(25);
    }
  }

  try {
    return fn();
  } finally {
    try { fs.rmSync(lockPath, { force: true }); } catch { /* ignore */ }
  }
}

export function decodeMacBundleRaw(raw: string): Record<string, string> | null {
  const candidates = [raw];
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && trimmed.length >= 2 && trimmed.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(trimmed)) {
    candidates.push(Buffer.from(trimmed, 'hex').toString('utf8'));
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') out[k] = v;
      }
      return out;
    } catch {
      continue;
    }
  }
  return null;
}

export function classifySecurityResult(result: Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>): SecurityLookupResult {
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    if (code === 'ETIMEDOUT') return { status: 'error', reason: '操作超时（钥匙串可能处于锁定状态或等待授权）' };
    return { status: 'error', reason: result.error.message || '执行 /usr/bin/security 失败' };
  }
  if (result.status === 0) {
    const value = (result.stdout || '').replace(/\n$/, '');
    return { status: 'ok', value };
  }
  const stderr = (result.stderr || '').trim();
  if (result.status === 44 || /could not be found in the keychain/i.test(stderr)) {
    return { status: 'not_found' };
  }
  if (result.status === 36 || /keychain.*locked|user interaction is not allowed/i.test(stderr) || result.status === 51) {
    return { status: 'error', reason: '登录钥匙串已锁定或当前环境不允许弹窗授权，请先解锁钥匙串' };
  }
  if (result.status === 128 || /user canceled/i.test(stderr)) {
    return { status: 'error', reason: '已取消钥匙串授权' };
  }
  const firstLine = stderr.split(/\r?\n/)[0] || `exit ${result.status}`;
  return { status: 'error', reason: firstLine };
}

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

function useMacSecurity() {
  return process.platform === 'darwin' && fs.existsSync(SECURITY);
}

function requireStore() {
  if (useFileStore()) return 'file' as const;
  if (useMacSecurity()) return 'mac' as const;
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

function securityFind(account: SecretAccount): SecurityLookupResult {
  const result = spawnSync(SECURITY, ['find-generic-password', '-s', SERVICE, '-a', account, '-w'], {
    encoding: 'utf8',
    timeout: 15000,
  });
  return classifySecurityResult(result);
}

function hasAnyMacServiceItem(): boolean {
  const result = spawnSync(SECURITY, ['find-generic-password', '-s', SERVICE], {
    encoding: 'utf8',
    timeout: 5000,
  });
  const classified = classifySecurityResult(result);
  return classified.status === 'ok';
}

function hasSwiftTool(): boolean {
  if (!fs.existsSync(SWIFT)) return false;
  const check = spawnSync('/usr/bin/xcode-select', ['-p'], {
    encoding: 'utf8',
    timeout: 3000,
  });
  return check.status === 0 && Boolean((check.stdout || '').trim());
}

function currentAppPaths() {
  const paths = new Set<string>([process.execPath]);
  try { paths.add(fs.realpathSync(process.execPath)); } catch { /* keep execPath */ }
  return paths;
}

function cleanTrustedPath(value: string) {
  return value.replace(/\0/g, '').trim();
}

function securityWrite(account: SecretAccount, secret: string) {
  const hex = Buffer.from(secret, 'utf8').toString('hex');
  const result = spawnSync(SECURITY, [
    'add-generic-password',
    '-U',
    '-a', account,
    '-s', SERVICE,
    '-l', SERVICE,
    '-T', SECURITY,
    '-X', hex,
  ], {
    encoding: 'utf8',
    timeout: 15000,
  });
  if (result.error || result.status !== 0) {
    const detail = classifySecurityResult(result);
    const reason = detail.status === 'error' ? detail.reason : `exit ${result.status}`;
    throw new Error(`无法写入系统钥匙串：${reason}`);
  }
}

function readMacBundleState():
  | { state: 'found'; data: Record<string, string> }
  | { state: 'not_found' } {
  const lookup = securityFind(BUNDLE_ACCOUNT);
  if (lookup.status === 'not_found') return { state: 'not_found' };
  if (lookup.status === 'error') {
    throw new Error(`无法读取系统钥匙串：${lookup.reason}`);
  }
  const parsed = decodeMacBundleRaw(lookup.value);
  if (!parsed) {
    throw new Error('系统钥匙串中的 kitecd 凭证格式异常，无法解析。请先检查或重新写入 Token。');
  }
  return { state: 'found', data: parsed };
}

function writeBundle(next: Record<string, string>) {
  securityWrite(BUNDLE_ACCOUNT, JSON.stringify(next));
}

function listMacAccess() {
  const access = new Map<string, string[]>();
  if (!hasSwiftTool()) return access;
  const swift = spawnSync(SWIFT, ['-e', `
import Foundation
import Security
let query: [String: Any] = [
  kSecClass as String: kSecClassGenericPassword,
  kSecAttrService as String: "kitecd",
  kSecMatchLimit as String: kSecMatchLimitAll,
  kSecReturnRef as String: true,
  kSecReturnAttributes as String: true,
  kSecUseAuthenticationUI as String: kSecUseAuthenticationUIFail
]
var result: CFTypeRef?
let status = SecItemCopyMatching(query as CFDictionary, &result)
guard status == errSecSuccess, let items = result as? [[String: Any]] else { exit(0) }
for item in items {
  guard let account = item[kSecAttrAccount as String] as? String else { continue }
  var paths: [String] = []
  if let raw = item[kSecValueRef as String] {
    let keyItem = raw as! SecKeychainItem
    var keychainAccess: SecAccess?
    if SecKeychainItemCopyAccess(keyItem, &keychainAccess) == errSecSuccess, let keychainAccess {
      var aclList: CFArray?
      SecAccessCopyACLList(keychainAccess, &aclList)
      if let acls = aclList as? [SecACL] {
        for acl in acls {
          var trusted: CFArray?
          var desc: CFString?
          var prompt = SecKeychainPromptSelector()
          SecACLCopyContents(acl, &trusted, &desc, &prompt)
          if let list = trusted as? [SecTrustedApplication] {
            for app in list {
              var data: CFData?
              if SecTrustedApplicationCopyData(app, &data) == errSecSuccess, let data {
                let path = String(decoding: data as Data, as: UTF8.self).replacingOccurrences(of: "\\0", with: "")
                if !path.isEmpty { paths.append(path) }
              }
            }
          }
        }
      }
    }
  }
  print(account + "\\t" + paths.joined(separator: "\\t"))
}
`], { encoding: 'utf8', timeout: 30000 });
  if (swift.status === 0) {
    for (const line of swift.stdout.split('\n')) {
      const parts = line.split('\t').map((part) => cleanTrustedPath(part)).filter(Boolean);
      const account = parts.shift();
      if (account && account !== BUNDLE_ACCOUNT) access.set(account, parts);
    }
  }
  return access;
}

function readLegacyAccount(account: SecretAccount, trusted: string[]): string | null {
  const apps = currentAppPaths();
  const nodeTrusted = trusted.some((app) => apps.has(app));
  const securityTrusted = trusted.includes(SECURITY);
  if (nodeTrusted) {
    const secret = osGet(account);
    if (secret) return secret;
  }
  if (securityTrusted) {
    const lookup = securityFind(account);
    if (lookup.status === 'ok' && lookup.value) return lookup.value;
  }
  return null;
}

export function collectLegacyMigration(
  access: Map<string, string[]>,
  reader: (account: string, trusted: string[]) => string | null,
): { migrated: Record<string, string>; skipped: string[] } {
  const migrated: Record<string, string> = {};
  const skipped: string[] = [];
  for (const [account, trusted] of access) {
    if (account === BUNDLE_ACCOUNT) continue;
    const secret = reader(account, trusted);
    if (secret) migrated[account] = secret;
    else skipped.push(account);
  }
  return { migrated, skipped };
}

function warnSkippedLegacy(skipped: string[]) {
  if (skipped.length === 0 || legacyMigrationWarned) return;
  legacyMigrationWarned = true;
  console.error(
    `[kite] 检测到旧版钥匙串项（${skipped.join(', ')}）由其他运行时创建，已跳过静默迁移以避免弹窗。如需使用请重新执行 kite auth set / kite config:set token / kite workspace init。`,
  );
}

function ensureMacBundleMigrated(createEmptyOnSkipped: boolean): Record<string, string> | null {
  const current = readMacBundleState();
  if (current.state === 'found') return current.data;
  if (!hasAnyMacServiceItem()) return null;

  const access = listMacAccess();
  if (access.size === 0) return null;

  const { migrated, skipped } = collectLegacyMigration(access, readLegacyAccount);
  warnSkippedLegacy(skipped);

  if (Object.keys(migrated).length > 0 || createEmptyOnSkipped) {
    writeBundle(migrated);
    return migrated;
  }
  return null;
}

function macGet(account: SecretAccount) {
  const current = readMacBundleState();
  if (current.state === 'found') {
    return current.data[account] || null;
  }
  if (!hasAnyMacServiceItem()) return null;
  return withMacKeychainLock(() => {
    const bundle = ensureMacBundleMigrated(false);
    return bundle ? (bundle[account] || null) : null;
  });
}

function macSet(account: SecretAccount, secret: string) {
  withMacKeychainLock(() => {
    const bundle = ensureMacBundleMigrated(true) || {};
    writeBundle({ ...bundle, [account]: secret });
  });
}

function macDelete(account: SecretAccount) {
  withMacKeychainLock(() => {
    const bundle = ensureMacBundleMigrated(false);
    if (!bundle) return;
    const next = { ...bundle };
    delete next[account];
    writeBundle(next);
  });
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

function storeGet(account: SecretAccount) {
  const store = requireStore();
  if (store === 'file') return fileGet(account);
  if (store === 'mac') return macGet(account);
  return osGet(account);
}

function storeSet(account: SecretAccount, secret: string) {
  const store = requireStore();
  if (store === 'file') fileSet(account, secret);
  else if (store === 'mac') macSet(account, secret);
  else osSet(account, secret);
}

export function migrateConfigSecrets(config: ReturnType<typeof readGlobalConfig>) {
  const next = { ...config };
  const pending: Array<[SecretAccount, string]> = [];
  if (next.token) pending.push(['admin', next.token]);
  for (const [id, secret] of Object.entries(next.projectToken || {})) {
    if (secret) pending.push([`project:${id}`, secret]);
  }
  for (const [id, secret] of Object.entries(next.workspaceToken || {})) {
    if (secret) pending.push([`workspace:${id}`, secret]);
  }
  if (pending.length > 0) {
    requireStore();
    for (const [account, secret] of pending) {
      if (!storeGet(account)) storeSet(account, secret);
    }
  }
  delete next.token;
  delete next.projectToken;
  delete next.workspaceToken;
  return next;
}

export function migrateAllLegacySecrets() {
  const config = readGlobalConfig();
  const hasLegacy = Boolean(
    config.token
    || (config.projectToken && Object.keys(config.projectToken).length > 0)
    || (config.workspaceToken && Object.keys(config.workspaceToken).length > 0),
  );
  if (!hasLegacy) return;
  writeGlobalConfig(migrateConfigSecrets(config));
}

export function getSecret(account: SecretAccount): string | null {
  const current = storeGet(account);
  if (current) return current;
  const legacy = legacyValue(account);
  if (!legacy) return null;
  storeSet(account, legacy);
  clearLegacy(account);
  return legacy;
}

export function setSecret(account: SecretAccount, secret: string) {
  storeSet(account, secret);
  clearLegacy(account);
}

export function deleteSecret(account: SecretAccount) {
  const store = requireStore();
  if (store === 'file') fileDelete(account);
  else if (store === 'mac') macDelete(account);
  else osDelete(account);
  clearLegacy(account);
}

export function workspaceAccount(workspaceId: string) {
  return `workspace:${workspaceId}`;
}

export function projectAccount(projectKey: string) {
  return `project:${projectKey}`;
}
