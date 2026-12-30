import * as NodeAssert from "node:assert/strict";

import { it } from "@effect/vitest";
import { NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { describe } from "vite-plus/test";

import {
  codexNativeAutomationAvailability,
  codexSkyNativePipeConfigOverrides,
  repairCodexNativeReplPaths,
} from "./CodexNativeReplRepair.ts";

const CuaMcpSchema = Schema.fromJsonString(
  Schema.Struct({
    mcpServers: Schema.Struct({
      cua_repl: Schema.Struct({
        command: Schema.String,
        env: Schema.Struct({
          NODE_REPL_NODE_PATH: Schema.String,
        }),
      }),
    }),
  }),
);
const decodeCuaMcp = Schema.decodeUnknownSync(CuaMcpSchema);

const createFakeCodexWindowsApp = Effect.fnUntraced(function* (
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  windowsAppsDir: string,
  packageFullName: string,
) {
  const base = path.join(windowsAppsDir, packageFullName);
  const files = [
    ["app", "resources", "codex.exe"],
    ["app", "resources", "cua_node", "bin", "node.exe"],
    ["app", "resources", "cua_node", "bin", "node_repl.exe"],
    [
      "app",
      "resources",
      "cua_node",
      "bin",
      "node_modules",
      "@oai",
      "sky",
      "bin",
      "windows",
      "codex-computer-use.exe",
    ],
  ] as const;
  for (const segments of files) {
    const full = path.join(base, ...segments);
    yield* fileSystem.makeDirectory(path.dirname(full), { recursive: true });
    yield* fileSystem.writeFileString(full, "stub");
  }
});

describe("CodexNativeReplRepair", () => {
  it.effect("repairs stale WindowsApps and bundled browser plugin paths idempotently", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "mx-codex-repl-repair-" });
      const windowsAppsDir = path.join(root, "WindowsApps");
      const codexHome = path.join(root, ".codex");
      const oldPkg = "OpenAI.Codex_26.1100.1.0_x64__2p2nqsd0c76g0";
      const newPkg = "OpenAI.Codex_26.1218.14179.0_x64__2p2nqsd0c76g0";
      yield* createFakeCodexWindowsApp(fileSystem, path, windowsAppsDir, newPkg);

      const latestBrowserService = path.join(
        codexHome,
        "plugins",
        "cache",
        "openai-bundled",
        "browser",
        "26.1218.102019",
        "scripts",
        "browser-service.mjs",
      );
      yield* fileSystem.makeDirectory(path.dirname(latestBrowserService), { recursive: true });
      yield* fileSystem.writeFileString(latestBrowserService, "export {};\n");

      const configPath = path.join(codexHome, "config.toml");
      yield* fileSystem.writeFileString(
        configPath,
        [
          `notify = [ "C:\\\\Program Files\\\\WindowsApps\\\\${oldPkg}\\\\app\\\\resources\\\\cua_node\\\\bin\\\\node_modules\\\\@oai\\\\sky\\\\bin\\\\windows\\\\codex-computer-use.exe", "turn-ended" ]`,
          "[mcp_servers.node_repl]",
          `command = 'C:\\Program Files\\WindowsApps\\${oldPkg}\\app\\resources\\cua_node\\bin\\node_repl.exe'`,
          "[mcp_servers.node_repl.env]",
          `NODE_REPL_NODE_PATH = 'C:\\Program Files\\WindowsApps\\${oldPkg}\\app\\resources\\cua_node\\bin\\node.exe'`,
          `CODEX_CLI_PATH = 'C:\\Program Files\\WindowsApps\\${oldPkg}\\app\\resources\\codex.exe'`,
          `NODE_REPL_TRUSTED_SERVICES = '{"browser":"C:/Users/test/.codex/plugins/cache/openai-bundled/browser/26.1100.100/scripts/browser-service.mjs","sky":"@oai/sky/service"}'`,
        ].join("\n"),
      );

      const cuaMcpPath = path.join(
        codexHome,
        "plugins",
        "cache",
        "openai-bundled",
        "unified-computer-use",
        "26.1218.102019",
        ".mcp.json",
      );
      yield* fileSystem.makeDirectory(path.dirname(cuaMcpPath), { recursive: true });
      yield* fileSystem.writeFileString(
        cuaMcpPath,
        JSON.stringify(
          {
            mcpServers: {
              cua_repl: {
                command: `C:\\Program Files\\WindowsApps\\${oldPkg}\\app\\resources\\cua_node\\bin\\node_repl.exe`,
                env: {
                  NODE_REPL_NODE_PATH: `C:\\Program Files\\WindowsApps\\${oldPkg}\\app\\resources\\cua_node\\bin\\node.exe`,
                },
              },
            },
          },
          null,
          2,
        ),
      );

      const first = yield* repairCodexNativeReplPaths({
        codexHome,
        platform: "win32",
        windowsAppsDir,
        allowAppxFallback: false,
      });
      NodeAssert.equal(first.activeWindowsApp?.packageFullName, newPkg);
      NodeAssert.equal(first.latestBrowserPluginVersion, "26.1218.102019");
      NodeAssert.deepEqual(first.repairedFiles.slice().sort(), [configPath, cuaMcpPath].sort());

      const repairedConfig = yield* fileSystem.readFileString(configPath);
      NodeAssert.ok(!repairedConfig.includes(oldPkg));
      NodeAssert.ok(repairedConfig.includes(newPkg));
      NodeAssert.ok(repairedConfig.includes("browser/26.1218.102019/scripts/browser-service.mjs"));
      NodeAssert.ok(!repairedConfig.includes("26.1100.100"));

      const repairedMcp = decodeCuaMcp(yield* fileSystem.readFileString(cuaMcpPath));
      NodeAssert.ok(repairedMcp.mcpServers.cua_repl.command.includes(newPkg));
      NodeAssert.ok(repairedMcp.mcpServers.cua_repl.env.NODE_REPL_NODE_PATH.includes(newPkg));

      const second = yield* repairCodexNativeReplPaths({
        codexHome,
        platform: "win32",
        windowsAppsDir,
        allowAppxFallback: false,
      });
      NodeAssert.deepEqual(second.repairedFiles, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("is a no-op on non-Windows platforms", () =>
    Effect.gen(function* () {
      const result = yield* repairCodexNativeReplPaths({
        codexHome: "/tmp/codex-home-unused",
        platform: "darwin",
        allowAppxFallback: false,
      });
      NodeAssert.deepEqual(result.repairedFiles, []);
      NodeAssert.equal(result.activeWindowsApp, null);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("overrides SKY_CUA_NATIVE_PIPE to 0 only when the configured Windows pipe is absent", () => {
    const mcpServers = {
      node_repl: {
        command: "node_repl.exe",
        env: {
          SKY_CUA_NATIVE_PIPE: "1",
          SKY_CUA_NATIVE_PIPE_DIRECTORY: "\\\\.\\pipe\\codex-computer-use-abc",
        },
      },
    };
    NodeAssert.deepEqual(
      codexSkyNativePipeConfigOverrides(mcpServers, {
        platform: "win32",
        availablePipes: new Set(["other-pipe"]),
      }),
      { "mcp_servers.node_repl.env.SKY_CUA_NATIVE_PIPE": "0" },
    );
    NodeAssert.deepEqual(
      codexSkyNativePipeConfigOverrides(mcpServers, {
        platform: "win32",
        availablePipes: new Set(["codex-computer-use-abc"]),
      }),
      {},
    );
    NodeAssert.deepEqual(
      codexSkyNativePipeConfigOverrides(mcpServers, {
        platform: "darwin",
        availablePipes: new Set(),
      }),
      {},
    );
  });

  it("detects native Chrome and Computer Use availability from Codex config", () => {
    NodeAssert.deepEqual(codexNativeAutomationAvailability(undefined), {
      nativeChrome: false,
      nativeComputerUse: false,
    });
    NodeAssert.deepEqual(
      codexNativeAutomationAvailability({
        mcp_servers: { node_repl: { command: "node_repl.exe", enabled: true } },
        plugins: { "chrome@openai-bundled": { enabled: true } },
      }),
      { nativeChrome: true, nativeComputerUse: true },
    );
    NodeAssert.deepEqual(
      codexNativeAutomationAvailability({
        mcp_servers: { node_repl: { command: "node_repl.exe", enabled: false } },
        plugins: {
          "chrome@openai-bundled": { enabled: true },
          "unified-computer-use@openai-bundled": { enabled: true },
        },
      }),
      { nativeChrome: false, nativeComputerUse: true },
    );
  });
});
