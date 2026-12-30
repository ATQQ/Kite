import { detectGitContext } from './repo-key.js';
import { resolveWorkspaceAuth, workspaceRequest } from './workspace.js';

type Json = Record<string, any>;

const TOOLS = [
  {
    name: 'task_inbox',
    description: '列出当前 Agent 可领取的待办任务',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'task_show',
    description: '查看任务详情',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'task_create',
    description: '记录一条任务。有 git remote 时对齐项目，没有则记为无关联任务',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        requirementId: { type: 'string' },
        cwd: { type: 'string' },
      },
      required: ['title'],
    },
  },
  {
    name: 'task_claim',
    description: '领取任务',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'task_update',
    description: '更新任务状态或进度',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        status: { type: 'string' },
        progress: { type: 'number' },
        summary: { type: 'string' },
      },
      required: ['id'],
    },
  },
  {
    name: 'task_release',
    description: '释放已领取的任务',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'project_resolve',
    description: '按当前目录的 git remote 对齐或创建项目',
    inputSchema: { type: 'object', properties: { cwd: { type: 'string' } } },
  },
  {
    name: 'workspace_board',
    description: '查看工作空间看板',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

function toolText(value: unknown, isError = false) {
  return {
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
    isError,
  };
}

async function callTool(name: string, args: Json) {
  const cwd = args.cwd || process.cwd();
  const auth = resolveWorkspaceAuth({ cwd, agent: process.env.KITE_AGENT || 'cursor' });
  const base = `/api/workspaces/${auth.workspaceId}`;
  const headers = { 'X-Kite-Agent': auth.agent };
  if (name === 'task_inbox') {
    const rows = await workspaceRequest(auth, `${base}/tasks?status=todo`, { headers });
    const inbox = (rows as any[]).filter((row) => !row.assignedProvider || row.assignedProvider === auth.agent);
    return toolText(inbox);
  }
  if (name === 'task_show') {
    return toolText(await workspaceRequest(auth, `${base}/tasks/${encodeURIComponent(args.id)}`, { headers }));
  }
  if (name === 'task_create') {
    if (args.requirementId) {
      return toolText(await workspaceRequest(auth, `${base}/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ requirementId: args.requirementId, title: args.title, description: args.description }),
      }));
    }
    const git = detectGitContext(cwd);
    return toolText(await workspaceRequest(auth, `${base}/capture`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: args.title,
        description: args.description,
        repoKey: git.repoKey,
        deployPath: git.repoKey ? git.deployPath : null,
        name: git.repoKey ? git.name : null,
      }),
    }));
  }
  if (name === 'task_claim') {
    return toolText(await workspaceRequest(auth, `${base}/tasks/${encodeURIComponent(args.id)}/claim`, { method: 'POST', headers, body: '{}' }));
  }
  if (name === 'task_update') {
    return toolText(await workspaceRequest(auth, `${base}/tasks/${encodeURIComponent(args.id)}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ status: args.status, progress: args.progress, summary: args.summary }),
    }));
  }
  if (name === 'task_release') {
    return toolText(await workspaceRequest(auth, `${base}/tasks/${encodeURIComponent(args.id)}/release`, { method: 'POST', headers, body: '{}' }));
  }
  if (name === 'project_resolve') {
    const git = detectGitContext(cwd);
    if (!git.repoKey) return toolText({ unlinked: true, reason: '当前目录没有 git remote' });
    return toolText(await workspaceRequest(auth, `${base}/projects/resolve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ repoKey: git.repoKey, deployPath: git.deployPath, name: git.name }),
    }));
  }
  if (name === 'workspace_board') {
    return toolText(await workspaceRequest(auth, `${base}/board`, { headers }));
  }
  return toolText(`Unknown tool ${name}`, true);
}

function respond(id: number | string | null, result: unknown) {
  writeMessage({ jsonrpc: '2.0', id, result });
}

function respondError(id: number | string | null, message: string) {
  writeMessage({ jsonrpc: '2.0', id, error: { code: -32000, message } });
}

function writeMessage(payload: unknown) {
  const body = Buffer.from(JSON.stringify(payload));
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

async function handle(message: Json) {
  const id = message.id ?? null;
  if (message.method === 'initialize') {
    respond(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'kite', version: '1.10.0' },
    });
    return;
  }
  if (message.method === 'notifications/initialized' || message.method === 'initialized') return;
  if (message.method === 'tools/list') {
    respond(id, { tools: TOOLS });
    return;
  }
  if (message.method === 'tools/call') {
    try {
      const result = await callTool(message.params?.name, message.params?.arguments || {});
      respond(id, result);
    } catch (error: any) {
      respond(id, toolText(error.message || 'tool failed', true));
    }
    return;
  }
  if (id !== null) respondError(id, `Unsupported method ${message.method}`);
}

export async function runMcpServer() {
  const stdin = process.stdin;
  stdin.setEncoding('utf8');
  let buffer = Buffer.alloc(0);
  stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
    while (true) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) {
        const lineEnd = buffer.indexOf('\n');
        if (lineEnd < 0) return;
        const line = buffer.subarray(0, lineEnd).toString('utf8').trim();
        buffer = buffer.subarray(lineEnd + 1);
        if (!line) continue;
        try { void handle(JSON.parse(line)); } catch (error: any) { respondError(null, error.message); }
        continue;
      }
      const header = buffer.subarray(0, headerEnd).toString('utf8');
      const match = header.match(/Content-Length:\s*(\d+)/i);
      if (!match) {
        buffer = buffer.subarray(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const start = headerEnd + 4;
      if (buffer.length < start + length) return;
      const body = buffer.subarray(start, start + length).toString('utf8');
      buffer = buffer.subarray(start + length);
      try { void handle(JSON.parse(body)); } catch (error: any) { respondError(null, error.message); }
    }
  });
  await new Promise<void>((resolve) => stdin.on('end', () => resolve()));
}
