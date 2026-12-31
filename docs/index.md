---
layout: home

hero:
  name: Kite
  text: 自动化项目部署工具
  tagline: 复制下面这段话发给你的 Agent，安装、启动、部署与协作全部交给它。
  actions:
    - theme: alt
      text: Agent 接入
      link: /guide/agent
    - theme: alt
      text: 快速开始
      link: /guide/quick-start

features:
  - title: 一个包全部内置
    details: 安装 @kitecd/cli 即包含 Web 管理台、Server 后端与 MCP 服务（kite mcp），无需额外安装或单独发布。
  - title: 升级不丢数据
    details: 项目、日志和默认部署目录保存在 ~/.kite，Token 存入系统钥匙串，不跟随包更新被覆盖。
  - title: Node / Bun 双运行时
    details: 内置服务基于标准 HTTP 与子进程能力，通过 --runtime auto|node|bun 自由切换。
---

<HomeStats />

## 适合什么场景

Kite 适合个人服务器、内网环境、小团队项目和测试环境的快速部署与多 Agent 协作。不需要在每个项目里维护复杂 SSH 脚本，也不需要分别部署前端、后端和 MCP 服务。

典型流程：

1. 复制上方 prompt 发给你的 Agent（或手动安装 `@kitecd/cli` 并运行 `kite serve`）。
2. 在 Web 管理台创建项目或工作空间。
3. 需要部署时直接让 Agent 执行 `kite push`，或在管理台实时查看日志与终端。
4. 需要多 Agent 协作时，从工作空间详情页复制接入 prompt 发给 Agent 即可自动接入 MCP。
