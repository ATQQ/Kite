import { afterAll, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cliEntry = path.join(here, '../src/index.ts');
const tempDirs: string[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function startMockServer() {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/api/workspaces/ws_mcp/board') {
        return Response.json({ counts: { projects: 1, requirements: 1, tasks: 2, unassigned: 1, documents: 0 }, agents: [] });
      }
      if (url.pathname === '/api/workspaces/ws_mcp/tasks/task_42') {
        return Response.json({ id: 'task_42', title: 'Inspect MCP', status: 'todo' });
      }
      return Response.json({ error: 'not found' }, { status: 404 });
    },
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

async function runMcpSession(input: string, opts: { cwd: string; home: string }) {
  const proc = Bun.spawn([process.execPath, cliEntry, 'mcp'], {
    cwd: opts.cwd,
    env: {
      ...process.env,
      KITE_HOME: opts.home,
      KITE_CREDENTIALS_FALLBACK: '1',
      KITE_AGENT: 'codex',
    },
    stdin: new Response(input),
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
  for (const server of servers) server.stop(true);
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('kite mcp stdio server', () => {
  it('speaks newline-delimited JSON and exposes all 8 tools including task_show', async () => {
    const home = makeTempDir('kite-mcp-home-');
    const cwd = makeTempDir('kite-mcp-repo-');
    const serverUrl = startMockServer();
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ serverUrl, telemetry: false }));
    fs.writeFileSync(path.join(home, 'credentials.json'), JSON.stringify({ 'workspace:ws_mcp': 'wst_mcp_test' }), { mode: 0o600 });
    fs.writeFileSync(path.join(cwd, 'kite.workspace.json'), JSON.stringify({ workspaceId: 'ws_mcp' }));

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'ping' },
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'task_show', arguments: { id: 'task_42' } } },
    ].map((msg) => JSON.stringify(msg)).join('\n') + '\n';

    const result = await runMcpSession(messages, { cwd, home });
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('Content-Length:');

    const responses = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
    expect(responses.length).toBe(4);
    expect(responses[0].result.serverInfo.name).toBe('kite');
    expect(responses[1].result).toEqual({});

    const toolNames = responses[2].result.tools.map((tool: any) => tool.name);
    expect(toolNames).toEqual([
      'task_inbox',
      'task_show',
      'task_create',
      'task_claim',
      'task_update',
      'task_release',
      'project_resolve',
      'workspace_board',
    ]);

    const taskPayload = JSON.parse(responses[3].result.content[0].text);
    expect(taskPayload.id).toBe('task_42');
    expect(responses[3].result.isError).toBe(false);
  });

  it('also supports Content-Length framing when client sends LSP-style headers', async () => {
    const home = makeTempDir('kite-mcp-cl-home-');
    const cwd = makeTempDir('kite-mcp-cl-repo-');
    const req = JSON.stringify({ jsonrpc: '2.0', id: 'init-1', method: 'initialize', params: {} });
    const framed = `Content-Length: ${Buffer.byteLength(req, 'utf8')}\r\n\r\n${req}`;

    const result = await runMcpSession(framed, { cwd, home });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Content-Length:');
    const body = result.stdout.split('\r\n\r\n')[1];
    const parsed = JSON.parse(body);
    expect(parsed.id).toBe('init-1');
    expect(parsed.result.protocolVersion).toBe('2024-11-05');
  });
});
