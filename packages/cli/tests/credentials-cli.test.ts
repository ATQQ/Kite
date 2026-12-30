import { afterAll, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';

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
