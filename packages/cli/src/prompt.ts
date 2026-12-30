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
      '你在替用户操作 Kite。先确认用户要做哪一件，再运行对应命令，并严格按打印出的说明执行：',
      '',
      '- 安装 CLI、启动服务、打开管理台：kite prompt setup',
      '- 部署当前项目：kite prompt deploy',
      '- 把当前仓库接入工作空间：kite prompt connect',
      '',
      '缺少服务地址、项目 ID、部署 Token、工作空间 ID 或 Workspace Token 时再问用户。',
      'Token 写入系统钥匙串，不写入仓库，也不在回复里复述。',
      '完成后用一两句话告诉用户结果，以及接下来可以让你做什么。',
    ].join('\n'),
    setup: [
      '把 Kite 装到本机可用。',
      '',
      '1. 运行 kite --version。命令不存在时，执行 npm install -g @kitecd/cli 或 bun add -g @kitecd/cli，再确认 kite --version。',
      '2. 用用户给出的服务地址检查 /api/health。用户没给地址时，检查 http://127.0.0.1:5431/api/health。已经可用就不要再启动一份。',
      '3. 服务不可用时，在后台运行 kite serve，等到打印出监听地址。默认地址是 http://127.0.0.1:5431。',
      '4. 告诉用户打开该地址。登录使用 kite serve 启动输出里的 Admin Token，让用户从那次输出里取。',
      '5. 回报 CLI 是否可用、服务地址，以及管理台是否已经能打开。',
    ].join('\n'),
    deploy: [
      '在当前项目根目录完成一次部署。',
      '',
      '1. 运行 kite --version。命令不存在时，先执行 kite prompt setup。',
      '2. 需要服务地址、项目 ID 和部署 Token。缺了就请用户从管理台的项目页复制。',
      '3. 还没有对应的 kite.config.json 时，运行 kite init --project <项目ID> --server <服务地址> --token <部署Token> --token-store global。outputDir 按项目产物目录设置，前端通常是 ./dist。部署前如需构建，先执行这个项目自己的构建命令。',
      '4. 目录里有多个 kite.config.<env>.json 时，带上 --env 再运行 kite push。只有一份配置时直接 kite push。',
      '5. 回报部署是否成功。',
    ].join('\n'),
    connect: [
      '在当前仓库根目录接入 Kite 工作空间。',
      '',
      '1. 运行 kite --version。命令不存在时，先安装 @kitecd/cli，再确认版本。',
      '2. 使用用户给出的工作空间 ID、服务地址和 Workspace Token。缺了就请用户从工作空间详情页复制接入 prompt。',
      '3. 运行 kite workspace init --workspace <工作空间ID> --server <服务地址> --token <Workspace Token>。',
      '4. 按你自己的类型运行 kite connect --agent <cursor|claude|codex|workbuddy|trae>。Cursor 用 cursor，Claude Code 用 claude，Codex 用 codex，Trae 用 trae，WorkBuddy 用 workbuddy。',
      '5. 运行 kite workspace status，确认工作空间 ID 与用户给出的一致。',
      '6. 当前会话已经有 Kite MCP 工具时，调用 workspace_board。还没有这些工具时，告诉用户新开一个对话后再用。',
      '7. 只回报是否接入成功，以及是否需要新开对话。',
      '',
      '接入后优先使用 MCP：task_inbox、task_show、task_create、task_claim、task_update、task_release、project_resolve、workspace_board。当前会话没有 MCP 时，改用对应的 kite task 或 kite workspace 命令。过程资料先 kite doc pull，再 kite doc push。',
    ].join('\n'),
  },
  en: {
    index: [
      'You are operating Kite for the user. Confirm which job they want, run the matching command, and follow the printed instructions:',
      '',
      '- Install the CLI, start the server, open the console: kite prompt setup',
      '- Deploy the current project: kite prompt deploy',
      '- Connect this repository to a workspace: kite prompt connect',
      '',
      'Ask the user only when the server URL, project ID, deploy token, workspace ID, or workspace token is missing.',
      'Store tokens in the OS keychain. Do not write them into the repository or repeat them in the reply.',
      'When finished, tell the user the result in one or two sentences, and what they can ask you to do next.',
    ].join('\n'),
    setup: [
      'Make Kite usable on this machine.',
      '',
      '1. Run kite --version. If the command is missing, run npm install -g @kitecd/cli or bun add -g @kitecd/cli, then check kite --version again.',
      '2. Check /api/health at the server URL the user gave. If they gave none, check http://127.0.0.1:5431/api/health. If it already responds, do not start another server.',
      '3. If the server is down, start kite serve in the background and wait until it prints the listen address. The default is http://127.0.0.1:5431.',
      '4. Tell the user to open that address. Login uses the Admin Token printed by kite serve; the user should take it from that output.',
      '5. Report whether the CLI works, the server URL, and whether the console can be opened.',
    ].join('\n'),
    deploy: [
      'Deploy the current project from its root.',
      '',
      '1. Run kite --version. If the command is missing, run kite prompt setup first.',
      '2. You need the server URL, project ID, and deploy token. If any are missing, ask the user to copy them from the project page in the console.',
      '3. If the matching kite.config.json is missing, run kite init --project <projectId> --server <serverUrl> --token <deployToken> --token-store global. Set outputDir to the build output; frontends usually use ./dist. If the project must be built before deploy, run that project build first.',
      '4. If the directory has more than one kite.config.<env>.json, run kite push with --env. If there is only one config, run kite push.',
      '5. Report whether the deploy succeeded.',
    ].join('\n'),
    connect: [
      'Connect the current repository to a Kite workspace.',
      '',
      '1. Run kite --version. If the command is missing, install @kitecd/cli and check the version again.',
      '2. Use the workspace ID, server URL, and workspace token from the user. If any are missing, ask the user to copy the setup prompt from the workspace page.',
      '3. Run kite workspace init --workspace <workspaceId> --server <serverUrl> --token <workspaceToken>.',
      '4. Run kite connect --agent <cursor|claude|codex|workbuddy|trae> for your own type. Cursor uses cursor, Claude Code uses claude, Codex uses codex, Trae uses trae, WorkBuddy uses workbuddy.',
      '5. Run kite workspace status and confirm the workspace ID matches the one the user gave.',
      '6. If this session already has Kite MCP tools, call workspace_board. If not, tell the user to start a new chat before using them.',
      '7. Report only whether setup succeeded and whether a new chat is required.',
      '',
      'After setup, prefer MCP: task_inbox, task_show, task_create, task_claim, task_update, task_release, project_resolve, workspace_board. If this session has no MCP, use the matching kite task or kite workspace command. For process notes, run kite doc pull before kite doc push.',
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
