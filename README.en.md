<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./apps/web/public/MXCode-Dark.svg" />
    <img src="./apps/web/public/MXCode-Light.svg" width="320" alt="MXCode" />
  </picture>
</p>

<h1 align="center">MXCode</h1>

<p align="center">
  <strong>Mind × Code</strong><br />
  Think it. Build it.
</p>

<p align="center">
  A local-first, open-source workbench for coding agents and collaborative AI teammates — bring your own subscriptions, zero telemetry.
</p>

<p align="center">
  <a href="./README.md">简体中文</a> ·
  <strong>English</strong>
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
  <a href="https://github.com/StudioHank/MyCodeX/releases/latest"><strong>Download for Windows</strong></a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="#run--build-from-source">Build from Source</a> ·
  <a href="https://github.com/StudioHank/MyCodeX/issues">Issues</a>
</p>

<p align="center">
  <img src="./.github/readme/hero.webp" width="100%" alt="MXCode desktop workbench with Bots collaboration preview" />
</p>

---

**MXCode** (repository: `MyCodeX`) runs locally on your machine and brings your coding agents (Claude Code, Codex, Cursor, Antigravity, and more) together with persistent **AI teammates (Bots)** inside one fast desktop and web interface.

Built on top of open-source [T3 Code](https://github.com/pingdotgg/t3code), MXCode introduces full MXCode branding, a collaborative Bots workspace, and removes outbound product telemetry and relay tracking so everything stays local and transparent.

## Highlights

| Area                             | What MXCode gives you                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bring Your Own Subscriptions** | Zero token markup — drives the agents and CLIs already installed and signed in on your machine.                                                       |
| **Multi-Agent Orchestration**    | Switch models or providers mid-thread with preserved context, plus subagents and reusable workflows.                                                  |
| **AI Teammates (Bots)**          | Collaborate like chatting with coworkers: dedicated roles, long-term memory, parallel conversations, `@Bot` task delegation, and live dispatch cards. |
| **Unified MCP & Skills**         | Manage MCP servers and Skills across providers in one place; invoke skills with `/` and tools with `@mcp:` right in the composer.                     |
| **Full Engineering Workbench**   | Isolated Git worktrees per thread, built-in diff review, commit/push/PR actions, terminal, built-in browser preview, and quota reset countdowns.      |
| **Local-First & Remote Ready**   | Open source and telemetry-free; one local server powers both desktop and web clients over LAN, SSH, or Tailscale.                                     |

## AI Teammates (Bots)

Beyond project-based coding threads, MXCode includes a dedicated workspace for ongoing multi-bot collaboration:

- **Dedicated roles & memory**: Give each bot its own persona, workspace, model, and tool permissions, backed by long-term memory, local knowledge files, and automatic reflection.
- **Natural task delegation**: Mention `@Bot` to hand off work directly. Track progress on embedded dispatch cards, inspect queues, steer mid-turn, interrupt, or retry anytime.
- **Effortless multi-conversation flow**: Clicking a bot in the sidebar smartly routes you to the active task, latest unread result/error, last opened view, or main chat. Collapsed lists keep running and queued threads visible, with one-click archive and restore.
- **Everyday polish**: Multi-attachment send failures preserve your draft and attachments with clear reasons; local image paths preview inline with lightbox zoom (while enforcing strict path bounds); sidebar quota bars show reset countdowns at a glance.

## Supported Agents & Protocols

- **Built-in integrations**: Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx
- **Open protocols**: Any [ACP](./docs/user/providers-acp.md)-compatible agent and external agents via [MCP](./docs/user/outside-agents.md)

## Current Limitations

- **Built-in browser**: Agents can open pages, click, type, scroll, capture screenshots, and record inside the [built-in browser](./docs/user/browser.md) with a visible live cursor. Click **Take Control** to step in manually and **Release Control** to hand it back.
- **What's not supported yet**: Agents operate inside the built-in browser only — full OS-level desktop control and attaching to your everyday Chrome tabs via extension are not implemented yet. The built-in browser uses an isolated profile (importing sessions is currently supported from Firefox, Zen, and Helium — see [Browser Import](./docs/user/browser-import.md)), so sign-ins require clicking **Take Control**.
- **Prebuilt installers**: Automated releases currently ship **Windows x64** (`NSIS .exe`) installers only. macOS and Linux users should build from source for now.

## Quick Start

### 1. Install the desktop app (Windows)

Download the latest Windows x64 installer (e.g., `MX-Code-0.1.101-x64.exe`) from [GitHub Releases](https://github.com/StudioHank/MyCodeX/releases/latest).

> Automated Windows builds are published via the [Windows Release workflow](./.github/workflows/mycodex-win-release.yml).

### 2. Sign in to at least one coding agent

- [Claude Code](https://claude.com/product/claude-code): run `claude auth login`
- [Codex CLI](https://developers.openai.com/codex/cli): run `codex login`

See the [install & provider guide](./docs/user/install.md) for additional agents.

## Run & Build from Source

### Prerequisites

- Install [Vite+](https://viteplus.dev/guide/) (`vp`), which automatically matches the repository's required Node `26.13.1` and `pnpm@12.14.0`
- For desktop packaging or the native resource monitor, install a Rust toolchain and your platform's C++ build tools (see the [development handbook](./docs/operations/00_development.md))
- On Windows, enable long paths when cloning:

```powershell
git clone -c core.longpaths=true https://github.com/StudioHank/MyCodeX.git
cd MyCodeX
```

### Local Development & Packaging

```bash
# Install dependencies
vp i

# Start server + web dev mode
vp run dev

# Start Electron desktop dev mode
vp run dev:desktop

# Build desktop artifacts (output to release/)
vp run dist:desktop:win     # Windows (NSIS)
vp run dist:desktop:dmg     # macOS (DMG)
vp run dist:desktop:linux   # Linux (AppImage)
```

## Documentation

| Topic                  | Links                                                                                                                                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Getting started**    | [Docs index](./docs/README.md) · [Install & first run](./docs/user/install.md) · [FAQ](./docs/user/faq.md)                                                                                                |
| **Workflows**          | [Source control & diff](./docs/user/source-control.md) · [Permission modes](./docs/user/permission-modes.md) · [Subagents](./docs/user/subagents.md) · [Workflows](./docs/user/workflows.md)              |
| **Tools & browser**    | [Built-in browser](./docs/user/browser.md) · [Import browser sessions](./docs/user/browser-import.md) · [MCP for external agents](./docs/user/outside-agents.md) · [Usage & quotas](./docs/user/usage.md) |
| **Remote & internals** | [Remote access](./docs/user/remote-access.md) · [Development handbook](./docs/operations/00_development.md) · [Architecture overview](./docs/internals/01_architecture.md)                                |

## Attribution & License

- Evolved from open-source [T3 Code](https://github.com/pingdotgg/t3code).
- Licensed under the [MIT License](./LICENSE).
