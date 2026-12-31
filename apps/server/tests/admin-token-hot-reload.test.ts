import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  __resetAdminTokenCache,
  getCurrentAdminToken,
  parseEnvFileValue,
  syncAdminTokenEnvCache,
  verifyAdminToken,
  verifyAdminTokenValue,
} from '../src/lib/auth.js';

const origAdminToken = process.env.ADMIN_TOKEN;
const origEnvFile = process.env.KITE_ENV_FILE;
const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-auth-hot-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  __resetAdminTokenCache();
  if (origAdminToken === undefined) delete process.env.ADMIN_TOKEN;
  else process.env.ADMIN_TOKEN = origAdminToken;
  if (origEnvFile === undefined) delete process.env.KITE_ENV_FILE;
  else process.env.KITE_ENV_FILE = origEnvFile;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('ADMIN_TOKEN hot-reload from .env.local', () => {
  it('parses plain, quoted and export-prefixed env entries', () => {
    expect(parseEnvFileValue('ADMIN_TOKEN=abc123\n', 'ADMIN_TOKEN')).toBe('abc123');
    expect(parseEnvFileValue('export ADMIN_TOKEN="quoted_val"\n', 'ADMIN_TOKEN')).toBe('quoted_val');
    expect(parseEnvFileValue("# ADMIN_TOKEN=ignored\nADMIN_TOKEN='single_val'\n", 'ADMIN_TOKEN')).toBe('single_val');
    expect(parseEnvFileValue('OTHER=1\n', 'ADMIN_TOKEN')).toBeNull();
  });

  it('hot-reloads when KITE_ENV_FILE changes without restarting the process', () => {
    const dir = makeTempDir();
    const envFile = path.join(dir, '.env.local');
    fs.writeFileSync(envFile, 'ADMIN_TOKEN=admin_first_token_1234567890\n');

    process.env.KITE_ENV_FILE = envFile;
    process.env.ADMIN_TOKEN = 'stale_pm2_env_token_0000000000';
    __resetAdminTokenCache();

    // Even if pm2 injected a stale env var, KITE_ENV_FILE wins on first read
    expect(getCurrentAdminToken()).toBe('admin_first_token_1234567890');
    expect(verifyAdminToken({ authorization: 'Bearer admin_first_token_1234567890' })).toBe(true);
    expect(verifyAdminTokenValue('stale_pm2_env_token_0000000000')).toBe(false);

    // Update file on disk -> hot-reloaded on next check
    fs.writeFileSync(envFile, 'OTHER=1\nADMIN_TOKEN=admin_second_token_9876543210\n');
    expect(verifyAdminTokenValue('admin_first_token_1234567890')).toBe(false);
    expect(verifyAdminToken({ authorization: 'Bearer admin_second_token_9876543210' })).toBe(true);

    // syncAdminTokenEnvCache keeps cache aligned after Web API update
    fs.writeFileSync(envFile, 'ADMIN_TOKEN=admin_third_token_abcdefgh1234\n');
    syncAdminTokenEnvCache('admin_third_token_abcdefgh1234', envFile);
    expect(getCurrentAdminToken()).toBe('admin_third_token_abcdefgh1234');
  });

  it('keeps existing process.env.ADMIN_TOKEN when KITE_ENV_FILE is unset and file is unchanged', () => {
    delete process.env.KITE_ENV_FILE;
    process.env.ADMIN_TOKEN = 'in_memory_test_token_1234567890';
    __resetAdminTokenCache();

    expect(getCurrentAdminToken()).toBe('in_memory_test_token_1234567890');
    expect(verifyAdminTokenValue('in_memory_test_token_1234567890')).toBe(true);
  });
});
