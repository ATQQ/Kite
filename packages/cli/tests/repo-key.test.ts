import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { detectGitContext, normalizeRepoKey } from '../src/repo-key.js';
import { connectAgent } from '../src/connect.js';

describe('repo key', () => {
  it('normalizes https and ssh remotes to the same key', () => {
    expect(normalizeRepoKey('git@github.com:Acme/Demo.git')).toBe('github.com/acme/demo');
    expect(normalizeRepoKey('https://github.com/acme/demo.git')).toBe('github.com/acme/demo');
    expect(normalizeRepoKey('')).toBeNull();
  });

  it('does not treat the local git root as a deploy path', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-repo-key-'));
    execFileSync('git', ['init'], { cwd, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:Acme/Demo.git'], { cwd, stdio: 'ignore' });
    const git = detectGitContext(cwd);
    expect(git.repoKey).toBe('github.com/acme/demo');
    expect(git.name).toBe(path.basename(cwd));
    expect(git.deployPath).toBeNull();
    fs.rmSync(cwd, { recursive: true, force: true });
  });
});

describe('connect', () => {
  it('writes a cursor MCP config without a token', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-connect-'));
    const file = connectAgent('cursor', { cwd, scope: 'project', command: 'kite' });
    const json = JSON.parse(fs.readFileSync(file, 'utf-8'));
    expect(json.mcpServers.kite).toEqual({ command: 'kite', args: ['mcp'] });
    expect(fs.readFileSync(file, 'utf-8')).not.toMatch(/wst_|token/i);
    connectAgent('cursor', { cwd, scope: 'project', command: 'kite' });
    const again = JSON.parse(fs.readFileSync(file, 'utf-8'));
    expect(Object.keys(again.mcpServers)).toEqual(['kite']);
    fs.rmSync(cwd, { recursive: true, force: true });
  });
});
