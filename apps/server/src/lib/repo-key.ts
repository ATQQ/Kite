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
