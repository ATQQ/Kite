# Agent 接入

Kite 的 MCP 服务（`kite mcp`）直接内置在 `@kitecd/cli` 发布包中，**不需要单独安装或发布任何额外包或二进制文件**。安装好 `@kitecd/cli` 后，Web 管理台、服务端、部署命令和 MCP 服务即可一起使用。

## 给用户的一句话入口

- 首次上手或部署项目：复制[首页](/)的 prompt 直接发给 Agent。
- 接入工作空间：打开管理台对应工作空间的详情页，点击「Agent 接入」卡片的复制按钮发给 Agent。

Agent 拿到消息后，会按 `kite prompt` 输出的分步指令自动完成安装、启动、部署或 MCP 接入：

```bash
kite prompt          # 入口路由
kite prompt setup    # 安装 CLI 并启动服务
kite prompt deploy   # 初始化并部署当前项目
kite prompt connect  # 接入工作空间与 MCP
```

支持 `--lang zh|en` 切换输出语言（默认 `zh`）。

---

## 给 Agent 的完整执行流程

### 1. 安装 CLI 与启动服务

1. 检查 `kite --version`。未安装时全局安装：

```bash
npm install -g @kitecd/cli
# 或
bun add -g @kitecd/cli
```

2. 探测目标地址的 `/api/health`（未指定时默认检查 `http://127.0.0.1:5431/api/health`）。如果已就绪直接复用，不要重复启动。
3. 服务未运行时在后台启动：

```bash
kite serve
```

默认监听 `http://127.0.0.1:5431`。首次启动会在日志中打印 Admin Token，提醒用户用它登录 Web 管理台（不要在无关回复里复述明文）。

### 2. 部署当前项目

在待部署项目的根目录执行：

1. 确认服务地址、项目 ID 和部署 Token（缺少时请用户从管理台项目页复制）。
2. 若尚无 `kite.config.json`，初始化配置（Token 自动写入本机系统钥匙串，不写进仓库）：

```bash
kite init \
  --project <项目ID> \
  --server <服务地址> \
  --token <部署Token> \
  --token-store global
```

3. 如项目需要先构建（如前端生成 `./dist`），先执行项目自身的构建命令，并确认 `kite.config.json` 中的 `outputDir` 匹配产物目录。
4. 推送部署：

```bash
kite push
# 多环境配置（存在 kite.config.<env>.json）时：
kite push --env <环境名>
```

### 3. 接入工作空间与 MCP

在需要协作的仓库根目录执行：

1. 用工作空间详情页里的参数初始化工作空间（幂等，会生成 `kite.workspace.json`、`.kite/workspace/`，并更新 `AGENTS.md` 中的受控区块；Token 只存入本机系统钥匙串）：

```bash
kite workspace init \
  --workspace <工作空间ID> \
  --server <服务地址> \
  --token <Workspace Token>
```

2. 为当前 Agent 客户端写入内置 MCP 配置（命令为 `kite mcp`，配置中不含任何 Token）：

```bash
kite connect --agent <cursor|claude|codex|workbuddy|trae>
```

各客户端默认写入路径（可通过 `--scope global` 改为全局配置，通过 `--skill project|global` 同步安装手册）：

| `--agent` | 项目级配置（默认） | 全局配置（`--scope global`） |
| --- | --- | --- |
| `cursor` | `.cursor/mcp.json` | `~/.cursor/mcp.json` |
| `claude` | `.mcp.json` | `~/.claude.json` |
| `codex` | `~/.codex/config.toml` | `~/.codex/config.toml` |
| `trae` | `.trae/mcp.json` | `~/.trae/mcp.json` |
| `workbuddy` | `.workbuddy/mcp.json` | `~/.workbuddy/mcp.json` |

3. 验证连接：

```bash
kite workspace status
```

确认输出的工作空间 ID 与目标一致。若当前对话已加载 Kite MCP 工具，调用 `workspace_board` 完成冒烟校验；若尚未加载，提醒用户新开一个对话即可生效。

### 4. 日常任务与文档协作

接入完成后，Agent 优先使用 MCP 工具；当前会话暂未加载 MCP 时，可使用对应的 CLI 命令回退。

- **接任务**：调用 `task_inbox` 查看待处理任务 → `task_show` 阅读详情 → `task_claim` 原子认领。
- **报进度与收尾**：过程中调用 `task_update` 更新状态/进度/摘要；完成或交还时调用 `task_release` 或将状态更新为 `done`。
- **随手记想法 / 建任务**：调用 `task_create`。当前目录有 `git remote` 时自动对齐已有项目或按服务端默认部署路径新建项目；无 git 时记为无关联任务。
- **看全局**：调用 `workspace_board` 查看项目、需求、任务、文档与各 Agent 状态。
- **同步过程文档**：修改已有文档前先 `kite doc pull <docId>`，编辑后再 `kite doc push <file>`（图片自动上传并重写为 `asset://`）。

---

## 内置 MCP 工具清单

`kite mcp` 通过 stdio 提供 JSON-RPC（兼容换行分隔 JSON 与 `Content-Length` 帧头），运行前从当前目录向上查找 `kite.workspace.json`，并从系统钥匙串读取对应 Workspace Token。

| 工具名 | 参数 | 说明 |
| --- | --- | --- |
| `task_inbox` | 无 | 列出当前 Agent 可领取或已指派给自己的待办任务 |
| `task_show` | `id`（必填） | 查看指定任务的详情与活动记录 |
| `task_create` | `title`（必填）、`description`、`requirementId`、`cwd` | 创建任务；不传 `requirementId` 时按当前目录 git remote 自动对齐项目，无 git 则记为无关联 |
| `task_claim` | `id`（必填） | 原子认领一条待办任务 |
| `task_update` | `id`（必填）、`status`、`progress`、`summary` | 更新任务状态、进度百分比与活动摘要 |
| `task_release` | `id`（必填） | 释放当前 Agent 已认领的任务 |
| `project_resolve` | `cwd`（可选） | 按当前目录的 git remote 对齐工作空间内已有项目或自动新建项目 |
| `workspace_board` | 无 | 获取工作空间看板统计、任务与 Agent 状态快照 |

### 安全约定

- **Token 不进仓库**：部署 Token、Admin Token 与 Workspace Token 均由 CLI 存入本机系统钥匙串（macOS 统一写入登录钥匙串的单项 `kitecd`，由系统 `/usr/bin/security` 读写，切换 Node 版本或升级 CLI 不重复弹窗；Windows 使用 Credential Manager）。
- **无 MCP 时的 CLI 回退**：`kite task inbox`、`kite task show <id>`、`kite task create`、`kite task claim <id>`、`kite task update <id>`、`kite task release <id>`、`kite workspace status`。
- **边界约束**：Agent 不管理工作空间成员、不轮换 Token、不删除需求、不改派其他 Agent 已认领的任务。
