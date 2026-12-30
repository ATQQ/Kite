import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { getKiteHome, readGlobalConfig, writeGlobalConfig } from './home.js';

const require = createRequire(import.meta.url);
const SERVICE = 'kitecd';
const BUNDLE_ACCOUNT = 'bundle';
const SECURITY = '/usr/bin/security';
let warned = false;
let macBundle: Record<string, string> | null | undefined;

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

function securityFind(account: SecretAccount) {
  const result = spawnSync(SECURITY, ['find-generic-password', '-s', SERVICE, '-a', account, '-w'], {
    encoding: 'utf8',
    timeout: 15000,
  });
  if (result.status !== 0) return null;
  const value = result.stdout.replace(/\n$/, '');
  return value || null;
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
  if (result.status !== 0) {
    throw new Error('无法写入系统钥匙串');
  }
}

function securityDelete(account: SecretAccount) {
  spawnSync(SECURITY, ['delete-generic-password', '-s', SERVICE, '-a', account], {
    encoding: 'utf8',
    timeout: 120000,
  });
}

function bundleItemExists() {
  const result = spawnSync(SECURITY, ['find-generic-password', '-s', SERVICE, '-a', BUNDLE_ACCOUNT], {
    encoding: 'utf8',
    timeout: 5000,
  });
  return result.status === 0;
}

function readBundle(): Record<string, string> | null {
  if (macBundle !== undefined) return macBundle;
  const raw = securityFind(BUNDLE_ACCOUNT);
  if (!raw) {
    macBundle = null;
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      macBundle = null;
      return null;
    }
    macBundle = parsed as Record<string, string>;
  } catch {
    macBundle = null;
  }
  return macBundle;
}

function writeBundle(next: Record<string, string>) {
  securityWrite(BUNDLE_ACCOUNT, JSON.stringify(next));
  macBundle = next;
}

function listMacAccess() {
  const access = new Map<string, string[]>();
  const swift = spawnSync('/usr/bin/swift', ['-e', `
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
`], { encoding: 'utf8', timeout: 60000 });
  if (swift.status === 0) {
    for (const line of swift.stdout.split('\n')) {
      const parts = line.split('\t').map((part) => cleanTrustedPath(part)).filter(Boolean);
      const account = parts.shift();
      if (account && account !== BUNDLE_ACCOUNT) access.set(account, parts);
    }
  }
  return access;
}

function readLegacyAccount(account: SecretAccount, trusted: string[]) {
  const apps = currentAppPaths();
  const nodeTrusted = trusted.some((app) => apps.has(app));
  const securityTrusted = trusted.includes(SECURITY);
  if (nodeTrusted) {
    const secret = osGet(account);
    if (secret) return secret;
  }
  if (securityTrusted) return securityFind(account);
  return null;
}

function migrateMacBundle() {
  if (bundleItemExists() || readBundle()) return;
  const access = listMacAccess();
  if (access.size === 0) return;
  const next: Record<string, string> = {};
  for (const [account, trusted] of access) {
    const secret = readLegacyAccount(account, trusted);
    if (!secret) throw new Error('无法读取系统钥匙串');
    next[account] = secret;
  }
  writeBundle(next);
}

function macGet(account: SecretAccount) {
  migrateMacBundle();
  if (!bundleItemExists()) return null;
  const bundle = readBundle();
  if (!bundle) throw new Error('无法读取系统钥匙串');
  return bundle[account] || null;
}

function macSet(account: SecretAccount, secret: string) {
  migrateMacBundle();
  const bundle = bundleItemExists() ? readBundle() : {};
  if (bundleItemExists() && !bundle) throw new Error('无法读取系统钥匙串');
  writeBundle({ ...(bundle || {}), [account]: secret });
}

function macDelete(account: SecretAccount) {
  migrateMacBundle();
  const bundle = bundleItemExists() ? readBundle() : {};
  if (bundleItemExists() && !bundle) throw new Error('无法读取系统钥匙串');
  const next = { ...(bundle || {}) };
  delete next[account];
  writeBundle(next);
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
