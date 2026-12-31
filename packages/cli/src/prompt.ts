const TOPICS = ['setup', 'deploy', 'connect'] as const;
export type PromptTopic = typeof TOPICS[number];
export type PromptLang = 'zh' | 'en';

function isTopic(value: string): value is PromptTopic {
  return (TOPICS as readonly string[]).includes(value);
}

function isLang(value: string): value is PromptLang {
  return value === 'zh' || value === 'en';
}

const TEXT: Record<PromptLang, Record<'index' | PromptTopic, string>> = {
  zh: {
    index: [
      '你在帮用户使用 Kite（@kitecd/cli 已内置 Web 管理台、服务端和 MCP，不需要额外装别的包）。',
      '先判断用户当下想做什么，再运行对应命令按步骤完成：',
      '',
      '- 安装并启动本机服务：kite prompt setup',
      '- 部署当前项目：kite prompt deploy',
      '- 把当前仓库接入工作空间与 MCP：kite prompt connect',
      '',
      '协作原则：',
      '- 缺服务地址、项目 ID、部署 Token、工作空间 ID 或 Workspace Token 时再问用户，不要一次抛一堆参数。',
      '- Token 只写入本机系统钥匙串，不写进仓库文件，也不在回复里复述明文。',
      '- 做完后用一两句日常话告诉用户结果，以及接下来可以直接让你做什么。',
    ].join('\n'),
    setup: [
      '目标：让 Kite 在这台机器上跑起来。',
      '',
      '1. 运行 `kite --version`。未安装时执行 `npm install -g @kitecd/cli`（或 `bun add -g @kitecd/cli`），再确认版本号。',
      '2. 探测用户提供地址的 `/api/health`；没给地址就查 `http://127.0.0.1:5431/api/health`。服务已可用就直接复用，不要重复启动。',
      '3. 服务未启动时，在后台运行 `kite serve`，等到输出监听地址（默认 `http://127.0.0.1:5431`）。',
      '4. 告诉用户直接打开管理台地址，登录用 `kite serve` 启动日志里打印的 Admin Token（不要在无关回复里重复明文）。',
      '5. 用简短自然的话回报结果：CLI 是否就绪、服务地址，以及现在可以打开管理台了。',
    ].join('\n'),
    deploy: [
      '目标：在当前项目根目录完成一次部署。',
      '',
      '1. 运行 `kite --version`。未安装时先按 `kite prompt setup` 完成安装。',
      '2. 确认服务地址、项目 ID 和部署 Token；缺哪项再请用户从管理台项目页复制。',
      '3. 还没有对应的 `kite.config.json` 时，运行：',
      '   `kite init --project <项目ID> --server <服务地址> --token <部署Token> --token-store global`',
      '   按项目实际产物目录设置 `outputDir`（前端通常是 `./dist`）；如需先构建，先执行项目自己的构建命令。',
      '4. 执行 `kite push`（存在多份 `kite.config.<env>.json` 时带上 `--env <环境>`）。',
      '5. 简短告诉用户部署结果，并说明以后只要说「帮我部署」就能继续推。',
    ].join('\n'),
    connect: [
      '目标：把当前仓库接入 Kite 工作空间并配好内置 MCP（已随 @kitecd/cli 打包，无需单独安装包）。',
      '',
      '1. 运行 `kite --version`。未安装时先全局安装 `@kitecd/cli` 再确认版本。',
      '2. 读取用户提供的工作空间 ID、服务地址和 Workspace Token；缺的话请用户从工作空间详情页点复制发过来。',
      '3. 在仓库根目录执行：',
      '   `kite workspace init --workspace <工作空间ID> --server <服务地址> --token <Workspace Token>`',
      '4. 按你自己的客户端类型接入 MCP：',
      '   `kite connect --agent <cursor|claude|codex|workbuddy|trae>`',
      '   （Cursor 用 cursor，Claude Code 用 claude，Codex 用 codex，Trae 用 trae，WorkBuddy 用 workbuddy）',
      '5. 运行 `kite workspace status`，确认工作空间 ID 与用户给的一致。',
      '6. 当前会话已有 Kite MCP 工具时，调用 `workspace_board` 验证；还没有则提醒用户新开一个对话即可生效。',
      '7. 用一两句轻松自然的话告诉用户接入是否成功、是否需要新开对话，不要复述 Token。',
      '',
      '接入后日常协作优先用 MCP：`task_inbox`、`task_show`、`task_create`、`task_claim`、`task_update`、`task_release`、`project_resolve`、`workspace_board`。',
      '当前会话没有 MCP 时改用 `kite task` / `kite workspace`；写过程文档先 `kite doc pull` 再 `kite doc push`。',
    ].join('\n'),
  },
  en: {
    index: [
      'You are helping the user with Kite (@kitecd/cli bundles the Web console, server, and MCP — no extra package needed).',
      'Pick the matching command for what the user wants now and follow its steps:',
      '',
      '- Install CLI and start the local server: kite prompt setup --lang en',
      '- Deploy the current project: kite prompt deploy --lang en',
      '- Connect this repo to a workspace and MCP: kite prompt connect --lang en',
      '',
      'Guidelines:',
      '- Only ask the user when server URL, project ID, deploy token, workspace ID, or workspace token is missing.',
      '- Store tokens in the OS keychain only. Never write them into the repo or echo them back in replies.',
      '- Reply in one or two friendly sentences with the result and what they can ask you to do next.',
    ].join('\n'),
    setup: [
      'Goal: get Kite running on this machine.',
      '',
      '1. Run `kite --version`. If missing, install globally with `npm install -g @kitecd/cli` (or `bun add -g @kitecd/cli`) and verify the version.',
      '2. Probe `/api/health` at the user-provided URL, or `http://127.0.0.1:5431/api/health` by default. Reuse it if already healthy.',
      '3. If down, start `kite serve` in the background and wait for its listen address (default `http://127.0.0.1:5431`).',
      '4. Share the console URL with the user and mention that the login password is the Admin Token printed by `kite serve`.',
      '5. Report briefly that the CLI and console are ready.',
    ].join('\n'),
    deploy: [
      'Goal: deploy the current project from its root directory.',
      '',
      '1. Run `kite --version`. If missing, complete `kite prompt setup --lang en` first.',
      '2. Make sure you have the server URL, project ID, and deploy token; ask the user to copy any missing item from the project page.',
      '3. If `kite.config.json` is missing, run:',
      '   `kite init --project <projectId> --server <serverUrl> --token <deployToken> --token-store global`',
      '   Set `outputDir` to the build output (usually `./dist` for frontends), and run the project build first if needed.',
      '4. Run `kite push` (pass `--env <name>` if multiple `kite.config.<env>.json` files exist).',
      '5. Report the result briefly and let the user know they can just ask to deploy again anytime.',
    ].join('\n'),
    connect: [
      'Goal: connect this repo to a Kite workspace and configure the built-in MCP server (included in @kitecd/cli).',
      '',
      '1. Run `kite --version`. If missing, install `@kitecd/cli` globally and verify the version.',
      '2. Use the workspace ID, server URL, and workspace token from the user; if missing, ask them to copy the prompt from the workspace page.',
      '3. At the repo root, run:',
      '   `kite workspace init --workspace <workspaceId> --server <serverUrl> --token <workspaceToken>`',
      '4. Configure MCP for your client:',
      '   `kite connect --agent <cursor|claude|codex|workbuddy|trae>`',
      '   (Cursor -> cursor, Claude Code -> claude, Codex -> codex, Trae -> trae, WorkBuddy -> workbuddy)',
      '5. Run `kite workspace status` and verify the workspace ID matches.',
      '6. If Kite MCP tools are already loaded in this session, call `workspace_board`; otherwise tell the user to open a new chat so MCP loads.',
      '7. Reply briefly with whether setup succeeded and whether a new chat is needed. Never repeat the token.',
      '',
      'After setup, prefer MCP tools: `task_inbox`, `task_show`, `task_create`, `task_claim`, `task_update`, `task_release`, `project_resolve`, `workspace_board`.',
      'Without MCP, fall back to `kite task` / `kite workspace`. For process docs, run `kite doc pull` before `kite doc push`.',
    ].join('\n'),
  },
};

export function renderAgentPrompt(topic: string | undefined, lang: string): string {
  if (!isLang(lang)) {
    throw new Error('Unsupported --lang. Use zh or en.');
  }
  if (!topic) return TEXT[lang].index;
  if (!isTopic(topic)) {
    throw new Error('Usage: kite prompt [setup|deploy|connect] [--lang zh|en]');
  }
  return TEXT[lang][topic];
}

export function printAgentPrompt(topic: string | undefined, lang: string) {
  console.log(renderAgentPrompt(topic, lang));
}
