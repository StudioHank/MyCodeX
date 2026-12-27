<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./apps/web/public/MXCode-Dark.svg" />
    <img src="./apps/web/public/MXCode-Light.svg" width="320" alt="MXCode" />
  </picture>
</p>

<h1 align="center">MXCode</h1>

<p align="center">
  <strong>Mind × Code</strong> · 思维与代码的融合<br />
  Think it. Build it. 所想，即所创。
</p>

<p align="center">
  本地优先的开源编程代理与数字员工工作台——自带订阅、无遥测，在一个界面里调度多款 Coding Agent 与协作小队。
</p>

<p align="center">
  <strong>简体中文</strong> ·
  <a href="./README.en.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/StudioHank/MyCodeX/releases/latest">
    <img src="https://img.shields.io/github/v/release/StudioHank/MyCodeX?label=Release&color=0024F5" alt="Latest Release" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-black" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Web%20%7C%20Source-555" alt="Platforms" />
</p>

<p align="center">
  <a href="https://github.com/StudioHank/MyCodeX/releases/latest"><strong>下载 Windows 版</strong></a> ·
  <a href="./docs/README.md">用户文档</a> ·
  <a href="#从源码运行与构建">从源码运行</a> ·
  <a href="https://github.com/StudioHank/MyCodeX/issues">反馈问题</a>
</p>

<p align="center">
  <img src="./.github/readme/hero.webp" width="100%" alt="MXCode 桌面工作台与数字员工协作预览" />
</p>

---

**MXCode**（仓库名 `MyCodeX`）运行在你自己的电脑上，把平时分散在各家终端里的编程代理（Claude Code、Codex、Cursor、Antigravity 等）和长期驻留的**数字员工（Bots）**收拢到同一个高速工作台里。

项目基于开源 [T3 Code](https://github.com/pingdotgg/t3code) 演进，完成全量 MXCode 品牌重构，并移除了外发产品遥测与中继追踪请求，专注本地可控与真实干活体验。

## 核心亮点

| 场景                    | MXCode 提供什么                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| **自带订阅（BYOS）**    | 不转售 Token，直接调用你本机已安装、已登录的各家代理与 CLI。                                        |
| **多代理同台协同**      | 同一对话内随时切换模型/代理并保留上下文，也支持子代理编排与工作流。                                 |
| **数字员工（Bots）**    | 像和同事协作一样开对话：独立岗位人设、长期记忆与成长复盘、多对话并行、`@Bot` 派单与结果卡片。       |
| **MCP 与技能统一管**    | 跨代理集中管理 MCP 与 Skills，输入框里用 `/` 调技能、用 `@mcp:` 直接点名工具。                      |
| **完整研发工作台**      | 每个线程可隔离在独立 Git Worktree，内置 Diff 审查、提交/推送/PR、终端、内置浏览器预览与配额倒计时。 |
| **本地优先 & 远程可用** | 去遥测、源码开源；同一套本地服务同时驱动桌面端与 Web 端，支持局域网、SSH 或 Tailscale 远程访问。    |

## 数字员工（Bots）：不止写代码，还能组个 AI 小队

除了按项目写代码，MXCode 内置了一套面向日常协作的数字员工工作区：

- **独立岗位与记忆**：为不同角色配置专属人设、工作区、模型与工具权限，自带长期记忆、知识库与成长复盘面板。
- **像发消息一样派活**：支持 `@Bot` 直接点名交办，协作过程以卡片形式跟进，可随时看排队进度、插队追问、打断或重试。
- **多对话不乱套**：点击侧栏数字员工时，按「正在活动 → 刚完成或出错未查看 → 上次界面 → 主对话」智能跳转；支持顶栏「新对话」、折叠列表时自动保留运行中/排队中会话，以及一键归档与恢复。
- **高频细节打磨**：多附件发送失败时保留草稿并提示原因；聊天区支持直接内嵌预览本机图片并点击放大（仍严格拦截越界路径）；侧栏直观展示各家模型额度与重置倒计时。

## 支持的代理与协议

只要本地安装并登录好对应工具，即可直接调度：

- **内置接入**：Claude Code、Codex、Cursor、OpenCode、Grok Build、Antigravity、Kiro、Pi、Muse Code、fx
- **通用协议**：任意兼容 [ACP](./docs/user/providers-acp.md) 的代理，以及通过 [MCP](./docs/user/outside-agents.md) 连接外部代理

## 能力边界（说在前头）

- **内置浏览器可以做什么**：AI 可在 MXCode 的[内置浏览器](./docs/user/browser.md)里自动打开网页、点击、输入、滚动、截图与录屏，界面实时显示光标；需要你出手时点**接管控制**，弄完点**释放控制**交还给 AI。
- **目前还做不到的**：AI 暂时只能操作这个内置浏览器，还不能像 Codex 桌面端那样操控其他桌面软件或通过插件直接接管你平时登录好的 Chrome 标签页；内置浏览器使用独立登录环境，Windows 上日常 Chrome 登录态暂无法直导（目前支持从 Firefox、Zen、Helium [导入会话](./docs/user/browser-import.md)），遇到登录页需手动点**接管控制**完成登录。
- **安装包平台现状**：目前自动发布仅提供 **Windows x64** 安装包（`NSIS .exe`）；macOS / Linux 用户暂需从源码构建。

## 快速上手

### 1. 安装桌面端（Windows）

前往 [GitHub Releases](https://github.com/StudioHank/MyCodeX/releases/latest) 下载最新的 Windows x64 安装包（如 `MX-Code-0.1.101-x64.exe`）。

> 仓库已配置 [Windows Release 工作流](./.github/workflows/mycodex-win-release.yml)，自动构建并发布 Windows 安装包。

### 2. 登录至少一个编程代理

使用前先在本地安装并登录至少一个代理，例如：

- [Claude Code](https://claude.com/product/claude-code)：安装后运行 `claude auth login`
- [Codex CLI](https://developers.openai.com/codex/cli)：安装后运行 `codex login`

更多提供商配置见 [安装与提供商指南](./docs/user/install.md)。

## 从源码运行与构建

### 环境准备

- 安装 [Vite+](https://viteplus.dev/guide/)（`vp`，会自动匹配仓库要求的 Node `26.13.1` 与 `pnpm@12.14.0`）
- 如需打包桌面端安装包或原生资源监控模块，需准备 Rust 工具链与对应平台 C++ 构建环境（详见 [开发与构建手册](./docs/operations/00_development.md)）
- Windows 克隆建议开启长路径：

```powershell
git clone -c core.longpaths=true https://github.com/StudioHank/MyCodeX.git
cd MyCodeX
```

### 本地开发与打包

```bash
# 安装依赖
vp i

# 启动服务端 + Web 开发模式
vp run dev

# 启动桌面端开发模式
vp run dev:desktop

# 打包桌面端（产物输出至 release/ 目录）
vp run dist:desktop:win     # Windows (NSIS)
vp run dist:desktop:dmg     # macOS (DMG)
vp run dist:desktop:linux   # Linux (AppImage)
```

## 文档导航

| 想了解什么       | 入口                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **新手入门**     | [文档总览](./docs/README.md) · [安装与首次运行](./docs/user/install.md) · [常见问题](./docs/user/faq.md)                                                                        |
| **日常工作流**   | [源码控制与 Diff](./docs/user/source-control.md) · [权限模式](./docs/user/permission-modes.md) · [子代理](./docs/user/subagents.md) · [工作流](./docs/user/workflows.md)        |
| **工具与浏览器** | [内置浏览器](./docs/user/browser.md) · [导入浏览器会话](./docs/user/browser-import.md) · [MCP 连接外部代理](./docs/user/outside-agents.md) · [配额与用量](./docs/user/usage.md) |
| **远程与开发**   | [远程访问指南](./docs/user/remote-access.md) · [开发与构建手册](./docs/operations/00_development.md) · [架构概览](./docs/internals/01_architecture.md)                          |

## 致谢与许可证

- 本项目基于开源 [T3 Code](https://github.com/pingdotgg/t3code) 演进并独立维护。
- 源代码采用 [MIT 许可证](./LICENSE)。
