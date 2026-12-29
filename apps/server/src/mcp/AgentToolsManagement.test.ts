import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The SDK's HTTP transport takes Node request objects.
import * as NodeHttp from "node:http";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Exercise native profile and skill files on a real filesystem.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Build paths for isolated test fixtures.
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { scanLocalAgentTools, testManagedMcp } from "./AgentToolsManagement.ts";
import {
  createManagedSkill,
  listManagedSkills,
  readManagedSkill,
  saveManagedSkill,
} from "./ManagedSkills.ts";
import {
  createAntigravityToolProfile,
  removeAntigravityToolProfile,
} from "../provider/Drivers/AntigravityToolProfile.ts";

const skillText = (name: string) =>
  `---\nname: ${name}\ndescription: Fixture skill\n---\nDirections.\n`;

describe("managed agent tools", () => {
  it("stores complete skill folders and rejects writes that escape or change identity", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mx-managed-skill-"));
    try {
      await expect(
        createManagedSkill(root, "fixture", [
          { path: "SKILL.md", contents: skillText("fixture") },
          { path: "../escape", contents: "escaped" },
        ]),
      ).rejects.toThrow("Invalid skill file path");
      expect(await listManagedSkills(root)).toEqual([]);
      await createManagedSkill(root, "fixture", [
        { path: "SKILL.md", contents: skillText("fixture") },
        { path: "references/example.txt", contents: "example" },
      ]);
      await expect(saveManagedSkill(root, "fixture", skillText("different"))).rejects.toThrow(
        "saved name",
      );
      await saveManagedSkill(root, "fixture", skillText("fixture") + "New directions.\n");
      expect(await readManagedSkill(root, "fixture")).toEqual({
        text: skillText("fixture") + "New directions.\n",
        files: ["SKILL.md", "references/example.txt"],
      });
    } finally {
      await NodeFSP.rm(root, { force: true, recursive: true });
    }
  });

  it("filters the Antigravity session configuration without changing its base profile", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mx-antigravity-tools-"));
    const profile = NodePath.join(root, "profile");
    const managedSkillsRoot = NodePath.join(root, "skills");
    const original = JSON.stringify({
      mcpServers: { duplicate: { command: "one" }, extra: { command: "two" } },
    });
    try {
      await NodeFSP.mkdir(NodePath.join(profile, "config"), { recursive: true });
      await NodeFSP.mkdir(NodePath.join(profile, "antigravity-acp"));
      await NodeFSP.writeFile(NodePath.join(profile, "antigravity-acp", "marker"), "base profile");
      await NodeFSP.writeFile(NodePath.join(profile, "config", "mcp_config.json"), original);
      for (const name of ["enabled-skill", "disabled-skill"]) {
        await createManagedSkill(managedSkillsRoot, name, [
          { path: "SKILL.md", contents: skillText(name) },
        ]);
      }
      const session = await createAntigravityToolProfile({
        profile,
        platform: "win32",
        managedSkillsRoot,
        tools: {
          servers: [],
          disabledSkills: ["disabled-skill"],
          managedMcpNames: ["duplicate"],
          fingerprint: "test",
        },
      });
      expect(session).toBeDefined();
      if (!session) throw new Error("Expected a session profile");
      expect(
        JSON.parse(
          await NodeFSP.readFile(NodePath.join(session, "config", "mcp_config.json"), "utf8"),
        ),
      ).toEqual({ mcpServers: { extra: { command: "two" } } });
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(session, "config", "skills.json"), "utf8")),
      ).toEqual({
        entries: [{ path: NodePath.join(managedSkillsRoot, "enabled-skill") }],
        inherits: [],
      });
      await removeAntigravityToolProfile(session);
      expect(
        await NodeFSP.readFile(NodePath.join(profile, "config", "mcp_config.json"), "utf8"),
      ).toBe(original);
      expect(
        await NodeFSP.readFile(NodePath.join(profile, "antigravity-acp", "marker"), "utf8"),
      ).toBe("base profile");
    } finally {
      await NodeFSP.rm(root, { force: true, recursive: true });
    }
  });

  it("lists actual MCP tools over an initialized HTTP connection", async () => {
    const mcp = new McpServer({ name: "fixture", version: "1.0.0" });
    mcp.registerTool("sample_tool", { description: "Fixture tool" }, () => ({ content: [] }));
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => "fixture-session",
    });
    await mcp.connect(transport);
    const server = NodeHttp.createServer((request, response) => {
      void transport.handleRequest(request, response);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("Missing fixture address");
      const tools = await testManagedMcp({
        name: "fixture",
        projectId: null,
        signal: new AbortController().signal,
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          mcpServers: {
            fixture: {
              enabled: true,
              transport: { type: "http", url: `http://127.0.0.1:${address.port}/mcp`, headers: [] },
            },
          },
        },
      });
      expect(tools).toEqual([{ name: "sample_tool", description: "Fixture tool" }]);
    } finally {
      await mcp.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  it("uses startupTimeoutSec (clamped to the timer limit) and defaults to 12 seconds when testing MCP connections", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const runWithTimeout = async (startupTimeoutSec?: number) => {
      const mcp = new McpServer({ name: "fixture", version: "1.0.0" });
      mcp.registerTool("sample_tool", { description: "Fixture tool" }, () => ({ content: [] }));
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => `fixture-timeout-${startupTimeoutSec ?? "default"}`,
      });
      await mcp.connect(transport);
      const server = NodeHttp.createServer((request, response) => {
        void transport.handleRequest(request, response);
      });
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
      });
      try {
        const address = server.address();
        if (address === null || typeof address === "string")
          throw new Error("Missing fixture address");
        await testManagedMcp({
          name: "fixture",
          projectId: null,
          signal: new AbortController().signal,
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            mcpServers: {
              fixture: {
                enabled: true,
                transport: {
                  type: "http",
                  url: `http://127.0.0.1:${address.port}/mcp`,
                  headers: [],
                  ...(startupTimeoutSec === undefined ? {} : { startupTimeoutSec }),
                },
              },
            },
          },
        });
      } finally {
        await mcp.close();
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
        });
      }
    };
    try {
      await runWithTimeout(undefined);
      expect(timeoutSpy).toHaveBeenLastCalledWith(12_000);

      await runWithTimeout(30);
      expect(timeoutSpy).toHaveBeenLastCalledWith(30_000);

      await runWithTimeout(99_999_999);
      expect(timeoutSpy).toHaveBeenLastCalledWith(2_147_483_647);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("aborts a hanging MCP connection test using the configured startupTimeoutSec", async () => {
    const server = NodeHttp.createServer((request) => {
      request.on("close", () => undefined);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("Missing fixture address");
      await expect(
        testManagedMcp({
          name: "slow",
          projectId: null,
          signal: new AbortController().signal,
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            mcpServers: {
              slow: {
                enabled: true,
                transport: {
                  type: "http",
                  url: `http://127.0.0.1:${address.port}/mcp`,
                  headers: [],
                  startupTimeoutSec: 0.08,
                },
              },
            },
          },
        }),
      ).rejects.toThrow();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  it("preserves cwd and timeout fields when scanning native Codex and Antigravity MCP configs", async () => {
    const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mx-agent-tools-scan-"));
    try {
      await NodeFSP.mkdir(NodePath.join(home, ".codex"), { recursive: true });
      await NodeFSP.mkdir(NodePath.join(home, ".gemini", "config"), { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(home, ".codex", "config.toml"),
        [
          "[mcp_servers.fdl_query]",
          'command = "node"',
          'args = ["src/mcp-server.mjs"]',
          'cwd = "C:/tools/fdl_query"',
          "startup_timeout_sec = 45",
          "tool_timeout_sec = 180",
        ].join("\n"),
      );
      await NodeFSP.writeFile(
        NodePath.join(home, ".gemini", "config", "mcp_config.json"),
        JSON.stringify({
          mcpServers: {
            finebi_roles: {
              command: "node",
              args: ["src/mcp.mjs"],
              timeoutSeconds: 240,
            },
          },
        }),
      );
      const scanned = await scanLocalAgentTools({
        home,
        root: NodePath.join(home, "managed-skills"),
        settings: DEFAULT_SERVER_SETTINGS,
      });
      const codexEntry = scanned.find(
        (item) => item.entry.source === "codex" && item.entry.name === "fdl_query",
      );
      const agyEntry = scanned.find(
        (item) => item.entry.source === "antigravity" && item.entry.name === "finebi_roles",
      );
      expect(
        codexEntry && "config" in codexEntry ? codexEntry.config.transport : undefined,
      ).toEqual({
        type: "stdio",
        command: "node",
        args: ["src/mcp-server.mjs"],
        env: [],
        cwd: "C:/tools/fdl_query",
        startupTimeoutSec: 45,
        toolTimeoutSec: 180,
      });
      expect(agyEntry && "config" in agyEntry ? agyEntry.config.transport : undefined).toEqual({
        type: "stdio",
        command: "node",
        args: ["src/mcp.mjs"],
        env: [],
        toolTimeoutSec: 240,
      });
    } finally {
      await NodeFSP.rm(home, { force: true, recursive: true });
    }
  });
});
