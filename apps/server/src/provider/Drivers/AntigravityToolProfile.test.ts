// @effect-diagnostics-next-line nodeBuiltinImport:off -- Exercise real temp profile junctions on disk.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Build fixture paths for both path styles.
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import type * as EffectAcpSchema from "effect-acp/compat";
import { describe, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";

import { wrapAntigravityRuntimeWithToolProfilePathRewrite } from "./AntigravityDriver.ts";
import {
  createAntigravityToolProfile,
  createAntigravityToolProfilePathRewriter,
  pruneOrphanedAntigravityToolProfiles,
  removeAntigravityToolProfile,
} from "./AntigravityToolProfile.ts";

describe("createAntigravityToolProfilePathRewriter", () => {
  const winProfile = "C:\\Users\\hank\\.t3\\userdata\\providers\\antigravity\\hash123";
  const winToolProfile = `${winProfile}\\.t3-tool-profiles\\session-mR0Tfs`;

  it("returns undefined when toolProfile is missing or equals profile", () => {
    expect(
      createAntigravityToolProfilePathRewriter({ profile: winProfile, toolProfile: undefined }),
    ).toBeUndefined();
    expect(
      createAntigravityToolProfilePathRewriter({
        profile: winProfile,
        toolProfile: winProfile.replaceAll("\\", "/"),
      }),
    ).toBeUndefined();
    expect(
      createAntigravityToolProfilePathRewriter({
        profile: winProfile,
        toolProfile: winProfile.toLowerCase(),
      }),
    ).toBeUndefined();
  });

  it("rewrites forward slash, backslash, mixed slash, drive-case, and file URI matches", () => {
    const rewriter = createAntigravityToolProfilePathRewriter({
      profile: winProfile,
      toolProfile: winToolProfile,
    })!;
    const forward = `${winToolProfile.replaceAll("\\", "/")}/antigravity-acp/brain/id/scratch/a.png`;
    const back = `${winToolProfile}\\antigravity-acp\\brain\\id\\scratch\\b.png`;
    const lowerMixed = `c:/users/hank/.t3/userdata/providers/antigravity/hash123\\.t3-tool-profiles/session-mr0tfs/antigravity-acp/brain/id/c.png`;
    const fileUri = `file:///c:/Users/hank/.t3/userdata/providers/antigravity/hash123/.t3-tool-profiles/session-mR0Tfs/antigravity-acp/brain/id/d.png`;

    expect(rewriter.rewriteText(`![a](${forward})`)).toBe(
      "![a](C:/Users/hank/.t3/userdata/providers/antigravity/hash123/antigravity-acp/brain/id/scratch/a.png)",
    );
    expect(rewriter.rewriteText(`path=${back}`)).toBe(
      `path=${winProfile}\\antigravity-acp\\brain\\id\\scratch\\b.png`,
    );
    expect(rewriter.rewriteText(lowerMixed)).toBe(
      "C:/Users/hank/.t3/userdata/providers/antigravity/hash123/antigravity-acp/brain/id/c.png",
    );
    expect(rewriter.rewriteText(fileUri)).toBe(
      "file:///C:/Users/hank/.t3/userdata/providers/antigravity/hash123/antigravity-acp/brain/id/d.png",
    );
  });

  it("leaves unrelated paths, longer session suffixes, and session-only configs untouched", () => {
    const rewriter = createAntigravityToolProfilePathRewriter({
      profile: winProfile,
      toolProfile: winToolProfile,
    })!;
    const forwardBase = winToolProfile.replaceAll("\\", "/");
    const samples = [
      `${forwardBase}-other/antigravity-acp/a.png`,
      `foo${forwardBase}/antigravity-acp/a.png`,
      `${forwardBase}/config/mcp_config.json`,
      `${winToolProfile}\\CONFIG\\SKILLS.JSON`,
      `${forwardBase}/config/skills.json`,
      "C:/Users/hank/Desktop/photo.png",
    ];
    for (const sample of samples) {
      expect(rewriter.rewriteText(sample)).toBe(sample);
    }
  });

  it("respects POSIX leading boundaries while still supporting file:// URIs", () => {
    const posixProfile = "/home/hank/.t3/providers/antigravity/h1";
    const posixToolProfile = `${posixProfile}/.t3-tool-profiles/session-xyz`;
    const rewriter = createAntigravityToolProfilePathRewriter({
      profile: posixProfile,
      toolProfile: posixToolProfile,
    })!;
    expect(rewriter.rewriteText(`/var${posixToolProfile}/antigravity-acp/a.png`)).toBe(
      `/var${posixToolProfile}/antigravity-acp/a.png`,
    );
    expect(rewriter.rewriteText(`file://${posixToolProfile}/antigravity-acp/a.png`)).toBe(
      `file://${posixProfile}/antigravity-acp/a.png`,
    );
    expect(rewriter.rewriteText(`${posixToolProfile.toUpperCase()}/antigravity-acp/a.png`)).toBe(
      `${posixToolProfile.toUpperCase()}/antigravity-acp/a.png`,
    );
  });

  it("buffers partial prefixes across streaming chunks without rewriting session-only configs", () => {
    const rewriter = createAntigravityToolProfilePathRewriter({
      profile: winProfile,
      toolProfile: winToolProfile,
    })!;
    const forwardBase = winToolProfile.replaceAll("\\", "/");
    const fullImage = `![shot](${forwardBase}/antigravity-acp/brain/1/shot.png)`;
    let out = "";
    for (const piece of [
      fullImage.slice(0, 20),
      fullImage.slice(20, 68),
      fullImage.slice(68, 86),
      fullImage.slice(86),
    ]) {
      out += rewriter.rewriteChunk("m1", piece);
    }
    for (const rest of rewriter.flush("m1")) out += rest.text;
    expect(out).toBe(
      "![shot](C:/Users/hank/.t3/userdata/providers/antigravity/hash123/antigravity-acp/brain/1/shot.png)",
    );

    const splitConfig = `read ${forwardBase}/config/mcp_config.json done`;
    let configOut = "";
    for (const piece of [
      splitConfig.slice(0, 82),
      splitConfig.slice(82, 95),
      splitConfig.slice(95),
    ]) {
      configOut += rewriter.rewriteChunk("m2", piece);
    }
    for (const rest of rewriter.flush("m2")) configOut += rest.text;
    expect(configOut).toBe(splitConfig);

    const falsePrefix = `${forwardBase}-extra/file.png`;
    const merged =
      rewriter.rewriteChunk("m3", forwardBase) +
      rewriter.rewriteChunk("m3", "-extra/file.png") +
      rewriter
        .flush("m3")
        .map((entry) => entry.text)
        .join("");
    expect(merged).toBe(falsePrefix);
  });

  it("keeps the rewritten path readable after the session tool profile is removed", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mx-ag-rewrite-"));
    const profile = NodePath.join(root, "profile");
    const managedSkillsRoot = NodePath.join(root, "skills");
    const scratchDir = NodePath.join(profile, "antigravity-acp", "brain", "b1", "scratch");
    const realFile = NodePath.join(scratchDir, "shot.png");
    try {
      await NodeFSP.mkdir(scratchDir, { recursive: true });
      await NodeFSP.mkdir(managedSkillsRoot, { recursive: true });
      await NodeFSP.writeFile(realFile, "png-bytes");

      const toolProfile = await createAntigravityToolProfile({
        profile,
        platform: HostProcess.Platform.defaultValue(),
        managedSkillsRoot,
        tools: {
          servers: [],
          disabledSkills: [],
          managedMcpNames: ["managed"],
          fingerprint: "test",
        },
      });
      expect(toolProfile).toBeDefined();
      const rewriter = createAntigravityToolProfilePathRewriter({
        profile,
        toolProfile,
      })!;
      const emitted = NodePath.join(
        toolProfile!,
        "antigravity-acp",
        "brain",
        "b1",
        "scratch",
        "shot.png",
      );
      const rewritten = rewriter.rewriteText(emitted.replaceAll("\\", "/"));

      await removeAntigravityToolProfile(toolProfile);
      await expect(NodeFSP.access(emitted)).rejects.toThrow();
      expect(await NodeFSP.readFile(rewritten, "utf8")).toBe("png-bytes");
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
});

describe("createAntigravityToolProfile deduplication", () => {
  it("deduplicates injected MCP servers by name and identical definition without dropping distinct tools", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mx-ag-dedup-"));
    const profile = NodePath.join(root, "profile");
    const managedSkillsRoot = NodePath.join(root, "skills");
    try {
      await NodeFSP.mkdir(NodePath.join(profile, "config"), { recursive: true });
      await NodeFSP.mkdir(managedSkillsRoot, { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(profile, "config", "mcp_config.json"),
        JSON.stringify({
          mcpServers: {
            fdl_query: {
              command: "node",
              args: ["C:\\tools\\fdl\\mcp-server.mjs"],
            },
            fdl_alias: {
              command: "node",
              args: ["c:/tools/fdl/mcp-server.mjs"],
            },
            distinct_tool: {
              command: "node",
              args: ["C:\\tools\\distinct\\mcp.mjs"],
            },
            distinct_cwd: {
              command: "node",
              args: ["C:\\tools\\fdl\\mcp-server.mjs"],
              cwd: "C:\\work\\different",
            },
          },
        }),
      );
      const toolProfile = await createAntigravityToolProfile({
        profile,
        platform: "win32",
        managedSkillsRoot,
        tools: {
          servers: [
            {
              name: "fdl_query",
              transport: {
                type: "stdio",
                command: "node",
                args: ["c:/tools/fdl/mcp-server.mjs"],
                env: [],
              },
            },
          ],
          disabledSkills: [],
          fingerprint: "test",
        },
      });
      expect(toolProfile).toBeDefined();
      const written = JSON.parse(
        await NodeFSP.readFile(NodePath.join(toolProfile!, "config", "mcp_config.json"), "utf8"),
      );
      expect(Object.keys(written.mcpServers).sort()).toEqual(["distinct_cwd", "distinct_tool"]);
      await removeAntigravityToolProfile(toolProfile);
    } finally {
      await NodeFSP.rm(root, { force: true, recursive: true });
    }
  });

  it("matches bare Windows command names against absolute executable paths without collapsing distinct paths", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mx-ag-exe-dedup-"));
    const profile = NodePath.join(root, "profile");
    const managedSkillsRoot = NodePath.join(root, "skills");
    try {
      await NodeFSP.mkdir(NodePath.join(profile, "config"), { recursive: true });
      await NodeFSP.mkdir(managedSkillsRoot, { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(profile, "config", "mcp_config.json"),
        JSON.stringify({
          mcpServers: {
            fdl_abs_alias: {
              command: "D:\\software\\nodejs\\node.EXE",
              args: ["C:\\tools\\fdl\\mcp-server.mjs"],
            },
            fdl_bare_alias: {
              command: "node",
              args: ["C:\\tools\\abs\\mcp-server.mjs"],
            },
            fdl_other_node: {
              command: "C:\\other-node\\node.exe",
              args: ["C:\\tools\\abs\\mcp-server.mjs"],
            },
            fdl_different_args: {
              command: "D:\\software\\nodejs\\node.exe",
              args: ["C:\\tools\\other\\mcp-server.mjs"],
            },
          },
        }),
      );
      const toolProfile = await createAntigravityToolProfile({
        profile,
        platform: "win32",
        managedSkillsRoot,
        tools: {
          servers: [
            {
              name: "fdl_query",
              transport: {
                type: "stdio",
                command: "node",
                args: ["c:/tools/fdl/mcp-server.mjs"],
                env: [],
              },
            },
            {
              name: "abs_tool",
              transport: {
                type: "stdio",
                command: "D:/software/nodejs/node.exe",
                args: ["c:/tools/abs/mcp-server.mjs"],
                env: [],
              },
            },
          ],
          disabledSkills: [],
          fingerprint: "test",
        },
      });
      expect(toolProfile).toBeDefined();
      const written = JSON.parse(
        await NodeFSP.readFile(NodePath.join(toolProfile!, "config", "mcp_config.json"), "utf8"),
      );
      expect(Object.keys(written.mcpServers).sort()).toEqual([
        "fdl_different_args",
        "fdl_other_node",
      ]);
      await removeAntigravityToolProfile(toolProfile);
    } finally {
      await NodeFSP.rm(root, { force: true, recursive: true });
    }
  });

  it("prunes only orphaned session directories whose recorded owner PID is dead", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mx-ag-prune-"));
    const profiles = NodePath.join(root, ".t3-tool-profiles");
    const deadDir = NodePath.join(profiles, "session-dead01");
    const liveDir = NodePath.join(profiles, "session-live01");
    const legacyDir = NodePath.join(profiles, "session-legacy");
    const excludedDir = NodePath.join(profiles, "session-self01");
    try {
      for (const dir of [deadDir, liveDir, legacyDir, excludedDir]) {
        await NodeFSP.mkdir(dir, { recursive: true });
      }
      await NodeFSP.writeFile(NodePath.join(deadDir, ".owner-pid"), JSON.stringify({ pid: 11111 }));
      await NodeFSP.writeFile(NodePath.join(liveDir, ".owner-pid"), JSON.stringify({ pid: 22222 }));
      await NodeFSP.writeFile(
        NodePath.join(excludedDir, ".owner-pid"),
        JSON.stringify({ pid: 11111 }),
      );

      const removed = await pruneOrphanedAntigravityToolProfiles(profiles, {
        isProcessAlive: (pid) => pid === 22222,
        excludeDirectory: excludedDir,
      });

      expect(removed).toEqual([deadDir]);
      await expect(NodeFSP.access(deadDir)).rejects.toThrow();
      await expect(NodeFSP.access(liveDir)).resolves.toBeUndefined();
      await expect(NodeFSP.access(legacyDir)).resolves.toBeUndefined();
      await expect(NodeFSP.access(excludedDir)).resolves.toBeUndefined();
    } finally {
      await NodeFSP.rm(root, { force: true, recursive: true });
    }
  });
});

describe("wrapAntigravityRuntimeWithToolProfilePathRewrite", () => {
  it.effect(
    "rewrites reply text and tool outputs while leaving rawInput and locations untouched",
    () =>
      Effect.gen(function* () {
        const profile = "C:\\Users\\hank\\.t3\\userdata\\providers\\antigravity\\h";
        const toolProfile = `${profile}\\.t3-tool-profiles\\session-1`;
        const forwardTool = toolProfile.replaceAll("\\", "/");
        const forwardProfile = profile.replaceAll("\\", "/");
        const rewriter = createAntigravityToolProfilePathRewriter({ profile, toolProfile })!;

        let upstream:
          | ((notification: EffectAcpSchema.SessionNotification) => Effect.Effect<void>)
          | undefined;
        const received: Array<EffectAcpSchema.SessionNotification> = [];
        const runtime = {
          handleSessionUpdate: (
            handler: (notification: EffectAcpSchema.SessionNotification) => Effect.Effect<void>,
          ) =>
            Effect.sync(() => {
              upstream = handler;
            }),
          prompt: () =>
            Effect.gen(function* () {
              yield* upstream!({
                sessionId: "s1",
                update: {
                  sessionUpdate: "agent_message_chunk",
                  messageId: "m1",
                  content: { type: "text", text: `See ${forwardTool.slice(0, 50)}` },
                },
              });
              yield* upstream!({
                sessionId: "s1",
                update: {
                  sessionUpdate: "agent_message_chunk",
                  messageId: "m1",
                  content: {
                    type: "text",
                    text: `${forwardTool.slice(50)}/antigravity-acp/a.png`,
                  },
                },
              });
              yield* upstream!({
                sessionId: "s1",
                update: {
                  sessionUpdate: "tool_call",
                  toolCallId: "t1",
                  title: "Read file",
                  rawInput: { path: `${forwardTool}/antigravity-acp/a.png` },
                  locations: [{ path: `${forwardTool}/antigravity-acp/a.png` }],
                  rawOutput: { savedTo: `${forwardTool}/antigravity-acp/a.png` },
                  content: [
                    {
                      type: "content",
                      content: {
                        type: "text",
                        text: `Wrote ${forwardTool}/antigravity-acp/a.png`,
                      },
                    },
                  ],
                },
              });
              yield* upstream!({
                sessionId: "s1",
                update: {
                  sessionUpdate: "agent_message",
                  messageId: "m2",
                  content: [{ type: "text", text: `Final ${forwardTool}/antigravity-acp/b.png` }],
                },
              });
              yield* upstream!({
                sessionId: "s1",
                update: {
                  sessionUpdate: "agent_message_chunk",
                  messageId: "m3",
                  content: { type: "text", text: `Tail ${forwardTool}` },
                },
              });
              return { stopReason: "end_turn" as const };
            }),
        } as unknown as AcpSessionRuntime.AcpSessionRuntime["Service"];

        const wrapped = wrapAntigravityRuntimeWithToolProfilePathRewrite(runtime, rewriter);
        yield* wrapped.handleSessionUpdate((notification) =>
          Effect.sync(() => {
            received.push(notification);
          }),
        );
        yield* wrapped.prompt({ prompt: [] });

        const m1Text = received
          .filter(
            (
              n,
            ): n is EffectAcpSchema.SessionNotification & {
              update: Extract<
                EffectAcpSchema.SessionUpdate,
                { sessionUpdate: "agent_message_chunk" }
              >;
            } => n.update.sessionUpdate === "agent_message_chunk" && n.update.messageId === "m1",
          )
          .map((n) => (n.update.content.type === "text" ? n.update.content.text : ""))
          .join("");
        expect(m1Text).toBe(`See ${forwardProfile}/antigravity-acp/a.png`);

        const toolCall = received.find((n) => n.update.sessionUpdate === "tool_call")!;
        if (toolCall.update.sessionUpdate !== "tool_call") throw new Error("expected tool_call");
        expect(toolCall.update.rawInput).toEqual({ path: `${forwardTool}/antigravity-acp/a.png` });
        expect(toolCall.update.locations).toEqual([
          { path: `${forwardTool}/antigravity-acp/a.png` },
        ]);
        expect(toolCall.update.rawOutput).toEqual({
          savedTo: `${forwardProfile}/antigravity-acp/a.png`,
        });
        expect(toolCall.update.content).toEqual([
          {
            type: "content",
            content: { type: "text", text: `Wrote ${forwardProfile}/antigravity-acp/a.png` },
          },
        ]);

        const agentMessage = received.find((n) => n.update.sessionUpdate === "agent_message")!;
        if (agentMessage.update.sessionUpdate !== "agent_message") {
          throw new Error("expected agent_message");
        }
        expect(agentMessage.update.content).toEqual([
          { type: "text", text: `Final ${forwardProfile}/antigravity-acp/b.png` },
        ]);

        const m3Text = received
          .filter(
            (
              n,
            ): n is EffectAcpSchema.SessionNotification & {
              update: Extract<
                EffectAcpSchema.SessionUpdate,
                { sessionUpdate: "agent_message_chunk" }
              >;
            } => n.update.sessionUpdate === "agent_message_chunk" && n.update.messageId === "m3",
          )
          .map((n) => (n.update.content.type === "text" ? n.update.content.text : ""))
          .join("");
        expect(m3Text).toBe(`Tail ${forwardTool}`);
      }),
  );
});
