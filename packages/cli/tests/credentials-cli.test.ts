import { afterAll, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import AdmZip from 'adm-zip';
import {
  classifySecurityResult,
  collectLegacyMigration,
  decodeMacBundleRaw,
} from '../src/credentials.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const cliEntry = path.join(here, '../src/index.ts');
const homes: string[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];

function tempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-cred-'));
  homes.push(home);
  return home;
}

async function runCli(args: string[], opts: { cwd: string; home: string; env?: Record<string, string> }) {
  const proc = Bun.spawn([process.execPath, cliEntry, ...args], {
    cwd: opts.cwd,
    env: {
      ...process.env,
      KITE_HOME: opts.home,
      KITE_CREDENTIALS_FALLBACK: '1',
      ...opts.env,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [status, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { status, stdout, stderr };
}

function writeProject(cwd: string, projectId: string, serverUrl: string) {
  fs.mkdirSync(path.join(cwd, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'dist', 'index.html'), 'ok');
  fs.writeFileSync(path.join(cwd, 'kite.config.json'), `${JSON.stringify({
    projectId,
    outputDir: './dist',
    files: ['**/*'],
    serverUrl,
  }, null, 2)}\n`);
}

function writeConfig(home: string, config: Record<string, unknown>) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.json'), `${JSON.stringify({ telemetry: false, ...config }, null, 2)}\n`);
}

function readJson(file: string) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function assertNoTokenInFile(file: string, token: string) {
  if (!fs.existsSync(file)) return;
  expect(fs.readFileSync(file, 'utf8')).not.toContain(token);
}

function writeImportZip(file: string, projectId: string, token: string, deployPath: string) {
  const zip = new AdmZip();
  const now = new Date().toISOString();
  zip.addFile('kite-export/manifest.json', Buffer.from(JSON.stringify({
    schemaVersion: 1,
    exportedAt: now,
    kiteVersion: 'test',
    includes: { settings: false, projects: true, deployments: false, artifacts: false },
    projectIds: [projectId],
    artifacts: [],
  })));
  zip.addFile('kite-export/projects.json', Buffer.from(JSON.stringify([{
    id: projectId,
    name: 'Imported',
    description: '',
    deploy_path: deployPath,
    token,
    pre_deploy_script: '',
    post_deploy_script: '',
    env: '',
    status: 'idle',
    created_at: now,
    updated_at: now,
  }])));
  zip.addFile('kite-export/settings.json', Buffer.from('[]'));
  zip.writeZip(file);
}

function listen(handler: (request: Request) => Response | Promise<Response>) {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: handler,
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

afterAll(() => {
  for (const server of servers) server.stop(true);
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
});

describe('CLI credential lookup', () => {
  it('lets kite push read a project token from the keychain store', async () => {
    const home = tempHome();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-push-'));
    homes.push(cwd);
    const seen: string[] = [];
    const serverUrl = listen(async (request) => {
      seen.push(request.headers.get('authorization') || '');
      return new Response(`${JSON.stringify({ event: 'status', status: 'success', deployId: 'dep_1', duration: '1ms' })}\n`, {
        headers: { 'content-type': 'application/x-ndjson' },
      });
    });
    writeConfig(home, { serverUrl });
    writeProject(cwd, 'proj_push', serverUrl);
    fs.writeFileSync(path.join(home, 'credentials.json'), `${JSON.stringify({ 'project:proj_push': 'kt_from_keychain' }, null, 2)}\n`, { mode: 0o600 });

    const result = await runCli(['push'], { cwd, home });
    expect(result.status).toBe(0);
    expect(seen.some((value) => value === 'Bearer kt_from_keychain')).toBe(true);
  });

  it('migrates a legacy config token and keeps --token ahead of the store', async () => {
    const home = tempHome();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-push-legacy-'));
    homes.push(cwd);
    const seen: string[] = [];
    const serverUrl = listen(async (request) => {
      seen.push(request.headers.get('authorization') || '');
      return new Response(`${JSON.stringify({ event: 'status', status: 'success', deployId: 'dep_2', duration: '1ms' })}\n`, {
        headers: { 'content-type': 'application/x-ndjson' },
      });
    });
    writeConfig(home, { serverUrl, projectToken: { proj_legacy: 'kt_legacy_config' } });
    writeProject(cwd, 'proj_legacy', serverUrl);

    const migrated = await runCli(['push'], { cwd, home });
    expect(migrated.status).toBe(0);
    expect(seen.at(-1)).toBe('Bearer kt_legacy_config');
    expect(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).projectToken?.proj_legacy).toBeUndefined();

    const overridden = await runCli(['push', '--token', 'kt_cli_flag'], { cwd, home });
    expect(overridden.status).toBe(0);
    expect(seen.at(-1)).toBe('Bearer kt_cli_flag');
  });

  it('lets kite doctor use the admin token from the keychain store', async () => {
    const home = tempHome();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-doctor-'));
    homes.push(cwd);
    const seen: string[] = [];
    const serverUrl = listen(async (request) => {
      const url = new URL(request.url);
      if (url.pathname === '/api/health') {
        return Response.json({ status: 'ok', uptime: 1, version: 'test' });
      }
      if (url.pathname === '/api/health/detail') {
        seen.push(request.headers.get('authorization') || '');
        return Response.json({
          db: { ok: true, path: 'kite.db', latencyMs: 1 },
          kiteHome: { path: home, writable: true, tmpWritable: true },
          disk: { percentUsed: 10, freeBytes: 1024 },
          deploy: { last5: [], successRate: 1 },
          runtime: { name: 'bun', version: 'test' },
          uptimeSec: 1,
        });
      }
      return new Response('missing', { status: 404 });
    });
    writeConfig(home, { serverUrl });
    fs.writeFileSync(path.join(home, 'credentials.json'), `${JSON.stringify({ admin: 'admin_from_keychain' }, null, 2)}\n`, { mode: 0o600 });

    const result = await runCli(['doctor', '--server', serverUrl], { cwd, home });
    expect(result.stdout + result.stderr).toContain('Remote DB');
    expect(seen).toEqual(['Bearer admin_from_keychain']);
    expect(result.stdout).not.toContain('admin_from_keychain');
  });

  it('lets env tokens override the keychain store on push', async () => {
    const home = tempHome();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-push-env-'));
    homes.push(cwd);
    const seen: string[] = [];
    const serverUrl = listen(async (request) => {
      seen.push(request.headers.get('authorization') || '');
      return new Response(`${JSON.stringify({ event: 'status', status: 'success', deployId: 'dep_3', duration: '1ms' })}\n`, {
        headers: { 'content-type': 'application/x-ndjson' },
      });
    });
    writeConfig(home, { serverUrl });
    writeProject(cwd, 'proj_env', serverUrl);
    fs.writeFileSync(path.join(home, 'credentials.json'), `${JSON.stringify({ 'project:proj_env': 'kt_from_keychain' }, null, 2)}\n`, { mode: 0o600 });
    fs.writeFileSync(path.join(cwd, '.env.local'), 'KITE_DEPLOY_TOKEN=kt_from_env\n');

    const result = await runCli(['push'], { cwd, home });
    expect(result.status).toBe(0);
    expect(seen.at(-1)).toBe('Bearer kt_from_env');
  });

  it('lets kite verify read a project token from the keychain store', async () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, 'site'), { recursive: true });
    writeConfig(home, { serverUrl: 'http://127.0.0.1:9' });
    fs.writeFileSync(path.join(home, 'credentials.json'), `${JSON.stringify({ 'project:proj_verify': 'kt_verify' }, null, 2)}\n`, { mode: 0o600 });
    const client = createClient({ url: `file:${path.join(home, 'kite.db')}` });
    await client.execute(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        deploy_path TEXT NOT NULL,
        token TEXT NOT NULL
      )
    `);
    await client.execute({
      sql: `INSERT INTO projects (id, name, deploy_path, token) VALUES (?, ?, ?, ?)`,
      args: ['proj_verify', 'Verify App', path.join(home, 'site'), 'kt_verify'],
    });
    client.close();

    const result = await runCli(['verify'], { cwd: home, home });
    expect(result.stdout).toContain('Verify App');
    expect(result.stdout).not.toContain('no project token');
    expect(result.stdout).not.toContain('kt_verify');
    expect(result.status).toBe(0);
  });
});

describe('CLI token writes', () => {
  it('stores kite init --token-store global in the credential store, not config.json', async () => {
    const home = tempHome();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-init-global-'));
    homes.push(cwd);
    writeConfig(home, { serverUrl: 'http://127.0.0.1:9' });

    const result = await runCli([
      'init',
      '--project', 'proj_init_global',
      '--token', 'kt_init_global',
      '--token-store', 'global',
    ], { cwd, home });

    expect(result.status).toBe(0);
    expect(readJson(path.join(home, 'credentials.json'))['project:proj_init_global']).toBe('kt_init_global');
    const config = readJson(path.join(home, 'config.json'));
    expect(config.projectToken).toBeUndefined();
    expect(config.token).toBeUndefined();
    assertNoTokenInFile(path.join(home, 'config.json'), 'kt_init_global');
    assertNoTokenInFile(path.join(cwd, 'kite.config.json'), 'kt_init_global');
    expect(fs.existsSync(path.join(cwd, '.env.local'))).toBe(false);
  });

  it('stores kite init --token-store local in .env.local only', async () => {
    const home = tempHome();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-init-local-'));
    homes.push(cwd);
    writeConfig(home, { serverUrl: 'http://127.0.0.1:9' });

    const result = await runCli([
      'init',
      '--project', 'proj_init_local',
      '--token', 'kt_init_local',
      '--token-store', 'local',
    ], { cwd, home });

    expect(result.status).toBe(0);
    expect(fs.readFileSync(path.join(cwd, '.env.local'), 'utf8')).toContain('KITE_DEPLOY_TOKEN=kt_init_local');
    expect(fs.existsSync(path.join(home, 'credentials.json'))).toBe(false);
    const config = readJson(path.join(home, 'config.json'));
    expect(config.projectToken).toBeUndefined();
    assertNoTokenInFile(path.join(home, 'config.json'), 'kt_init_local');
  });

  it('stores config:set, auth set and keeps leftover config tokens out of files', async () => {
    const home = tempHome();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-config-set-'));
    homes.push(cwd);
    writeProject(cwd, 'proj_set', 'http://127.0.0.1:9');
    writeConfig(home, {
      serverUrl: 'http://127.0.0.1:9',
      token: 'admin_legacy_file',
      projectToken: { proj_legacy_keep: 'kt_legacy_keep' },
    });

    const setToken = await runCli(['config:set', 'token', 'kt_config_set'], { cwd, home });
    expect(setToken.status).toBe(0);
    expect(readJson(path.join(home, 'credentials.json'))['project:proj_set']).toBe('kt_config_set');
    expect(readJson(path.join(home, 'credentials.json')).admin).toBe('admin_legacy_file');
    expect(readJson(path.join(home, 'credentials.json'))['project:proj_legacy_keep']).toBe('kt_legacy_keep');

    const auth = await runCli(['auth', 'set', '--token', 'admin_auth_set'], { cwd, home });
    expect(auth.status).toBe(0);
    expect(readJson(path.join(home, 'credentials.json')).admin).toBe('admin_auth_set');

    const listed = await runCli(['config:list'], { cwd, home });
    expect(listed.status).toBe(0);
    expect(listed.stdout).not.toContain('kt_config_set');
    expect(listed.stdout).not.toContain('admin_auth_set');

    const shown = await runCli(['config'], { cwd, home });
    expect(shown.status).toBe(0);
    expect(shown.stdout).not.toContain('kt_config_set');

    const configText = fs.readFileSync(path.join(home, 'config.json'), 'utf8');
    expect(configText).not.toContain('kt_config_set');
    expect(configText).not.toContain('admin_auth_set');
    expect(configText).not.toContain('admin_legacy_file');
    expect(configText).not.toContain('kt_legacy_keep');
    const config = readJson(path.join(home, 'config.json'));
    expect(config.token).toBeUndefined();
    expect(config.projectToken).toBeUndefined();
  });

  it('stores imported project tokens in the credential store and migrates leftover config tokens', async () => {
    const home = tempHome();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-import-'));
    homes.push(cwd);
    writeConfig(home, {
      projectToken: { proj_old: 'kt_old_config' },
    });
    const zipPath = path.join(cwd, 'kite-export.zip');
    writeImportZip(zipPath, 'proj_imported', 'kt_imported', path.join(home, 'site'));

    const result = await runCli(['import', zipPath, '--no-restore-artifacts'], { cwd, home });
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('kt_imported');
    expect(readJson(path.join(home, 'credentials.json'))['project:proj_imported']).toBe('kt_imported');
    expect(readJson(path.join(home, 'credentials.json'))['project:proj_old']).toBe('kt_old_config');

    const config = readJson(path.join(home, 'config.json'));
    expect(config.projectToken).toBeUndefined();
    expect(config.serverUrl).toBe('http://127.0.0.1:5431');
    assertNoTokenInFile(path.join(home, 'config.json'), 'kt_imported');
    assertNoTokenInFile(path.join(home, 'config.json'), 'kt_old_config');
    expect(fs.existsSync(path.join(cwd, '.env.local'))).toBe(false);
  });
});

describe('macOS keychain bundle helpers & CLI diagnostics', () => {
  it('decodes plain JSON and hex-encoded UTF-8 bundle payloads', () => {
    expect(decodeMacBundleRaw('{"admin":"tok_1","workspace:ws_1":"wst_1"}')).toEqual({
      admin: 'tok_1',
      'workspace:ws_1': 'wst_1',
    });

    const utf8Json = JSON.stringify({ 'project:前端': 'kt_中文_123' });
    const hex = Buffer.from(utf8Json, 'utf8').toString('hex');
    expect(decodeMacBundleRaw(hex)).toEqual({ 'project:前端': 'kt_中文_123' });

    expect(decodeMacBundleRaw('not-json')).toBeNull();
    expect(decodeMacBundleRaw('[]')).toBeNull();
  });

  it('distinguishes errSecItemNotFound from locked, canceled and timeout errors', () => {
    expect(classifySecurityResult({ status: 0, stdout: 'secret\n', stderr: '', error: undefined })).toEqual({
      status: 'ok',
      value: 'secret',
    });
    expect(classifySecurityResult({ status: 44, stdout: '', stderr: 'The specified item could not be found in the keychain.', error: undefined })).toEqual({
      status: 'not_found',
    });
    const locked = classifySecurityResult({ status: 36, stdout: '', stderr: 'User interaction is not allowed.', error: undefined });
    expect(locked.status).toBe('error');
    const canceled = classifySecurityResult({ status: 128, stdout: '', stderr: 'User canceled the operation.', error: undefined });
    expect(canceled.status).toBe('error');
    const timeoutErr = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
    const timedOut = classifySecurityResult({ status: null, stdout: '', stderr: '', error: timeoutErr });
    expect(timedOut.status).toBe('error');
  });

  it('migrates readable legacy items and reports unreadable ones without blocking', () => {
    const access = new Map<string, string[]>([
      ['admin', ['/usr/bin/security']],
      ['workspace:ws_old', ['/opt/old-node/bin/node']],
      ['bundle', ['/usr/bin/security']],
    ]);
    const { migrated, skipped } = collectLegacyMigration(access, (account) => {
      if (account === 'admin') return 'admin_ok';
      return null;
    });
    expect(migrated).toEqual({ admin: 'admin_ok' });
    expect(skipped).toEqual(['workspace:ws_old']);
  });

  it('prints actionable hint on doctor 401 admin token mismatch', async () => {
    const home = tempHome();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cli-doctor-401-'));
    homes.push(cwd);
    const serverUrl = listen((request) => {
      const url = new URL(request.url);
      if (url.pathname === '/api/health') {
        return Response.json({ status: 'ok', uptime: 1, version: 'test' });
      }
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    });
    writeConfig(home, { serverUrl });
    fs.writeFileSync(path.join(home, 'credentials.json'), JSON.stringify({ admin: 'wrong_admin' }), { mode: 0o600 });

    const result = await runCli(['doctor', '--server', serverUrl], { cwd, home });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('kite auth set --token');
  });
});
