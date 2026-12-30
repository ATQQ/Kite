import { execFileSync } from 'node:child_process';
import path from 'node:path';

export function normalizeRepoKey(input: string | null | undefined): string | null {
  const raw = String(input || '').trim();
  if (!raw) return null;
  let host = '';
  let pathName = '';
  const ssh = raw.match(/^git@([^:]+):(.+)$/i);
  if (ssh) {
    host = ssh[1];
    pathName = ssh[2];
  } else {
    try {
      const withProto = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
      const url = new URL(withProto);
      host = url.hostname;
      pathName = url.pathname;
    } catch {
      return null;
    }
  }
  host = host.toLowerCase().replace(/^www\./, '');
  pathName = pathName.replace(/^\/+/, '').replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase();
  if (!host || !pathName || pathName === '/') return null;
  return `${host}/${pathName}`;
}

export function detectGitContext(cwd = process.cwd()): { repoKey: string | null; deployPath: string | null; name: string | null } {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    let remote = '';
    try {
      remote = execFileSync('git', ['remote', 'get-url', 'origin'], {
        cwd: top,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch { /* no origin */ }
    return {
      repoKey: remote ? normalizeRepoKey(remote) : null,
      deployPath: null,
      name: path.basename(top),
    };
  } catch {
    return { repoKey: null, deployPath: null, name: null };
  }
}
