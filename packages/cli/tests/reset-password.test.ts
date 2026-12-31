import { afterAll, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEnvFileValue, writeServeState } from '../src/home.js';
import { resolveAdminEnvFile, runResetPassword } from '../src/reset-password.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const cliEntry = path.join(here, '../src/index.ts');
const cliBin = path.join(here, '../bin/kite.js');
const tempDirs: string[] = [];

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('failed to allocate port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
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

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('kite reset-password', () => {
  it('creates .env.local with 0600 on --random and never creates kite.db.json', async () => {
    const home = makeTempDir('kite-rp-home-');
    const cwd = makeTempDir('kite-rp-cwd-');

    const res = await runCli(['reset-password', '--random'], { cwd, home });
    expect(res.status).toBe(0);

    const envFile = path.join(cwd, '.env.local');
    expect(fs.existsSync(envFile)).toBe(true);
    const token = readEnvFileValue(envFile, 'ADMIN_TOKEN');
    expect(token).toMatch(/^admin_[a-f0-9]{32}$/);
    expect(res.stdout).toContain(envFile);
    expect(res.stdout).toContain(token!);
    expect(fs.existsSync(path.join(home, 'kite.db.json'))).toBe(false);

    if (process.platform !== 'win32') {
      const mode = fs.statSync(envFile).mode & 0o777;
      expect(mode).toBe(0o600);
    }
  });

  it('updates ADMIN_TOKEN with --password while preserving other .env.local variables and comments', async () => {
    const home = makeTempDir('kite-rp-preserve-home-');
    const cwd = makeTempDir('kite-rp-preserve-cwd-');
    const envFile = path.join(cwd, '.env.local');
    fs.writeFileSync(
      envFile,
      '# local env\nKITE_DEPLOY_TOKEN=kt_keep_me\nADMIN_TOKEN=old_token_1234567890abcd\nCUSTOM_FLAG=yes\n',
    );

    const strongToken = 'admin_CustomStrongToken987654321';
    const res = await runCli(['admin', 'reset-password', '--password', strongToken], { cwd, home });
    expect(res.status).toBe(0);

    const content = fs.readFileSync(envFile, 'utf-8');
    expect(content).toContain('# local env');
    expect(content).toContain('KITE_DEPLOY_TOKEN=kt_keep_me');
    expect(content).toContain('CUSTOM_FLAG=yes');
    expect(content).toContain(`ADMIN_TOKEN=${strongToken}`);
    expect(content).not.toContain('old_token_1234567890abcd');
    expect(content.match(/ADMIN_TOKEN=/g)?.length).toBe(1);
    expect(res.stdout).not.toContain('[warn]');
  });

  it('warns on weak password and rejects empty or newline passwords', async () => {
    const home = makeTempDir('kite-rp-weak-home-');
    const cwd = makeTempDir('kite-rp-weak-cwd-');

    const weak = await runCli(['reset-password', '--password', 'short123'], { cwd, home });
    expect(weak.status).toBe(0);
    expect(weak.stdout).toContain('[warn]');
    expect(readEnvFileValue(path.join(cwd, '.env.local'), 'ADMIN_TOKEN')).toBe('short123');

    const prevHome = process.env.KITE_HOME;
    process.env.KITE_HOME = home;
    try {
      await expect(runResetPassword({ password: '   ', cwd, probeServer: false })).rejects.toThrow('cannot be empty');
      await expect(runResetPassword({ password: 'abc\nOTHER=1', cwd, probeServer: false })).rejects.toThrow('newline');
    } finally {
      if (prevHome === undefined) delete process.env.KITE_HOME;
      else process.env.KITE_HOME = prevHome;
    }
  });

  it('defaults to random token in non-TTY mode when no flag is given', async () => {
    const home = makeTempDir('kite-rp-nontty-home-');
    const cwd = makeTempDir('kite-rp-nontty-cwd-');

    const res = await runCli(['reset-password'], { cwd, home });
    expect(res.status).toBe(0);
    const token = readEnvFileValue(path.join(cwd, '.env.local'), 'ADMIN_TOKEN');
    expect(token).toMatch(/^admin_[a-f0-9]{32}$/);
  });

  it('resolves serve-state.json envFile when run outside the serve directory and honors --env-file', async () => {
    const home = makeTempDir('kite-rp-state-home-');
    const serveDir = makeTempDir('kite-rp-serve-dir-');
    const otherDir = makeTempDir('kite-rp-other-dir-');
    const explicitEnv = path.join(otherDir, 'custom.env');
    const serveEnv = path.join(serveDir, '.env.local');
    fs.writeFileSync(serveEnv, 'ADMIN_TOKEN=admin_initial1234567890abcdef\n');

    const prevHome = process.env.KITE_HOME;
    process.env.KITE_HOME = home;
    try {
      writeServeState({
        cwd: serveDir,
        envFile: serveEnv,
        host: '127.0.0.1',
        port: 5499,
        mode: 'foreground',
        updatedAt: new Date().toISOString(),
      });

      const resolvedFromOther = resolveAdminEnvFile({ cwd: otherDir });
      expect(resolvedFromOther.source).toBe('serve-state');
      expect(resolvedFromOther.envFile).toBe(serveEnv);

      const resolvedExplicit = resolveAdminEnvFile({ cwd: otherDir, envFile: explicitEnv });
      expect(resolvedExplicit.source).toBe('flag');
      expect(resolvedExplicit.envFile).toBe(explicitEnv);

      const r = await runResetPassword({ cwd: otherDir, random: true, probeServer: false });
      expect(r.envFile).toBe(serveEnv);
      expect(readEnvFileValue(serveEnv, 'ADMIN_TOKEN')).toBe(r.token);
    } finally {
      if (prevHome === undefined) delete process.env.KITE_HOME;
      else process.env.KITE_HOME = prevHome;
    }
  });

  it('leaves legacy kite.db.json untouched and emits a migration notice', async () => {
    const home = makeTempDir('kite-rp-legacy-home-');
    const cwd = makeTempDir('kite-rp-legacy-cwd-');
    const legacyPath = path.join(home, 'kite.db.json');
    const legacyRaw = `${JSON.stringify({ adminToken: 'legacy_old_token', projects: [{ id: 'p1' }] }, null, 2)}\n`;
    fs.writeFileSync(legacyPath, legacyRaw);

    const res = await runCli(['reset-password', '--random'], { cwd, home });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('kite.db.json');
    expect(fs.readFileSync(legacyPath, 'utf-8')).toBe(legacyRaw);
  });

  it('hot-reloads ADMIN_TOKEN on a live kite serve instance without restart', async () => {
    const serverBundle = path.join(here, '../dist/server/index.js');
    if (!fs.existsSync(serverBundle)) return;

    const home = makeTempDir('kite-rp-live-home-');
    const serveDir = makeTempDir('kite-rp-live-dir-');
    const otherDir = makeTempDir('kite-rp-live-caller-');
    const port = await getFreePort();
    const initialToken = 'admin_InitialLiveToken1234567890';
    fs.writeFileSync(path.join(serveDir, '.env.local'), `ADMIN_TOKEN=${initialToken}\n`, { mode: 0o600 });

    const proc = Bun.spawn([process.execPath, cliBin, 'serve', '--runtime', 'bun', '--host', '127.0.0.1', '--port', String(port)], {
      cwd: serveDir,
      env: {
        ...process.env,
        KITE_HOME: home,
        KITE_SEED_DEMO_PROJECT: 'false',
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });

    try {
      const base = `http://127.0.0.1:${port}`;
      let ready = false;
      for (let i = 0; i < 40; i++) {
        try {
          const res = await fetch(`${base}/api/health`);
          if (res.ok) { ready = true; break; }
        } catch { /* wait */ }
        await new Promise((r) => setTimeout(r, 150));
      }
      expect(ready).toBe(true);

      const beforeOk = await fetch(`${base}/api/settings/status`, {
        headers: { Authorization: `Bearer ${initialToken}` },
      });
      expect(beforeOk.status).toBe(200);

      // Run reset-password from a different directory (picks up serve-state.json automatically)
      const reset = await runCli(['reset-password', '--random'], { cwd: otherDir, home });
      expect(reset.status).toBe(0);
      expect(reset.stdout).toContain('no restart required');

      const newToken = readEnvFileValue(path.join(serveDir, '.env.local'), 'ADMIN_TOKEN')!;
      expect(newToken).not.toBe(initialToken);

      const oldRes = await fetch(`${base}/api/settings/status`, {
        headers: { Authorization: `Bearer ${initialToken}` },
      });
      expect(oldRes.status).toBe(401);

      const newRes = await fetch(`${base}/api/settings/status`, {
        headers: { Authorization: `Bearer ${newToken}` },
      });
      expect(newRes.status).toBe(200);
    } finally {
      proc.kill('SIGTERM');
      await proc.exited;
    }
  });
});
