import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const CODEX_NATIVE_REPL_SERVER_NAMES = new Set(["node_repl", "cua_repl"]);

export function isCodexNativeReplServerName(name: string): boolean {
  return CODEX_NATIVE_REPL_SERVER_NAMES.has(name);
}

const REQUIRED_WINDOWS_APP_RELATIVE_PATHS = [
  ["app", "resources", "codex.exe"],
  ["app", "resources", "cua_node", "bin", "node.exe"],
  ["app", "resources", "cua_node", "bin", "node_repl.exe"],
  ["app", "resources", "cua_node", "bin", "node_modules"],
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

const WINDOWS_APPS_PACKAGE_DIR_PATTERN = /^OpenAI\.Codex_(\d+(?:\.\d+){3})_[^\\/_]+__([0-9a-z]+)$/i;

const WINDOWS_APPS_PATH_REFERENCE_PATTERN =
  /([A-Za-z]:\\{1,2}Program Files\\{1,2}WindowsApps\\{1,2})(OpenAI\.Codex_\d+(?:\.\d+){3}_[^\\/"']+?__[0-9a-z]+)(?=\\{1,2}app\\{1,2}resources\\{1,2}(?:cua_node\\{1,2}bin\\|codex\.exe))/gi;

const BROWSER_SERVICE_REFERENCE_PATTERN =
  /(plugins(?:\/|\\{1,2})cache(?:\/|\\{1,2})openai-bundled(?:\/|\\{1,2})browser(?:\/|\\{1,2}))([^\\/"'\s]+)((?:\/|\\{1,2})scripts(?:\/|\\{1,2})browser-service\.mjs)/gi;

const AppxCodexPackageSchema = Schema.fromJsonString(
  Schema.Struct({
    PackageFullName: Schema.String,
    Version: Schema.String,
    InstallLocation: Schema.String,
  }),
);
const decodeAppxCodexPackage = Schema.decodeUnknownOption(AppxCodexPackageSchema);
const decodeJsonObject = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

export interface ActiveCodexWindowsApp {
  readonly packageFullName: string;
  readonly version: string;
  readonly installLocation: string;
}

export interface CodexNativeReplRepairResult {
  readonly repairedFiles: ReadonlyArray<string>;
  readonly activeWindowsApp: ActiveCodexWindowsApp | null;
  readonly latestBrowserPluginVersion: string | null;
}

function compareNumericVersionStrings(left: string, right: string): number {
  const leftParts = left.split(".").map((part) => Number.parseInt(part, 10));
  const rightParts = right.split(".").map((part) => Number.parseInt(part, 10));
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index++) {
    const a = Number.isFinite(leftParts[index]) ? leftParts[index]! : 0;
    const b = Number.isFinite(rightParts[index]) ? rightParts[index]! : 0;
    if (a !== b) return a - b;
  }
  return left.localeCompare(right);
}

function isNumericVersion(value: string): boolean {
  return /^\d+(?:\.\d+)*$/.test(value);
}

const hasValidWindowsAppLayout = Effect.fnUntraced(function* (
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  installLocation: string,
) {
  for (const segments of REQUIRED_WINDOWS_APP_RELATIVE_PATHS) {
    const target = path.join(installLocation, ...segments);
    const exists = yield* fileSystem.exists(target).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return false;
  }
  return true;
});

const queryAppxCodexPackage = Effect.fn("CodexNativeReplRepair.queryAppxCodexPackage")(
  function* () {
    const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
    if (spawner._tag === "None") return null;
    const script =
      "$p = Get-AppxPackage -Name OpenAI.Codex | Where-Object { $_.Status -eq 'Ok' } | Sort-Object Version -Descending | Select-Object -First 1; if ($p) { @{ PackageFullName = $p.PackageFullName; Version = [string]$p.Version; InstallLocation = $p.InstallLocation } | ConvertTo-Json -Compress }";
    const output = yield* spawner.value
      .string(
        ChildProcess.make("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          script,
        ]),
      )
      .pipe(
        Effect.map((value) => value.trim()),
        Effect.orElseSucceed(() => ""),
      );
    if (!output) return null;
    return Option.match(decodeAppxCodexPackage(output), {
      onNone: () => null,
      onSome: (parsed): ActiveCodexWindowsApp => ({
        packageFullName: parsed.PackageFullName,
        version: parsed.Version,
        installLocation: parsed.InstallLocation,
      }),
    });
  },
);

const discoverActiveCodexWindowsApp = Effect.fn(
  "CodexNativeReplRepair.discoverActiveCodexWindowsApp",
)(function* (options: { readonly windowsAppsDir: string; readonly allowAppxFallback?: boolean }) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fileSystem
    .readDirectory(options.windowsAppsDir)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const candidates: Array<ActiveCodexWindowsApp> = [];
  for (const entry of entries) {
    const match = WINDOWS_APPS_PACKAGE_DIR_PATTERN.exec(entry);
    if (!match?.[1]) continue;
    candidates.push({
      packageFullName: entry,
      version: match[1],
      installLocation: path.join(options.windowsAppsDir, entry),
    });
  }
  candidates.sort((left, right) => compareNumericVersionStrings(right.version, left.version));
  for (const candidate of candidates) {
    if (yield* hasValidWindowsAppLayout(fileSystem, path, candidate.installLocation)) {
      return candidate;
    }
  }

  if (options.allowAppxFallback === false) return null;
  const appx = yield* queryAppxCodexPackage();
  if (appx && (yield* hasValidWindowsAppLayout(fileSystem, path, appx.installLocation))) {
    return appx;
  }
  return null;
});

const discoverLatestBundledBrowserService = Effect.fn(
  "CodexNativeReplRepair.discoverLatestBundledBrowserService",
)(function* (codexHome: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const browserRoot = path.join(codexHome, "plugins", "cache", "openai-bundled", "browser");
  const entries = yield* fileSystem
    .readDirectory(browserRoot)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const versions = entries
    .filter((entry) => isNumericVersion(entry))
    .sort((left, right) => compareNumericVersionStrings(right, left));
  for (const version of versions) {
    const servicePath = path.join(browserRoot, version, "scripts", "browser-service.mjs");
    if (yield* fileSystem.exists(servicePath).pipe(Effect.orElseSucceed(() => false))) {
      return version;
    }
  }
  return null;
});

function formatBackupStamp(now: DateTime.Utc): string {
  return DateTime.formatIso(now)
    .replace(/[^0-9]/g, "")
    .slice(0, 17);
}

interface ScannedTargetFile {
  readonly filePath: string;
  readonly validateJson: boolean;
  readonly original: string;
  readonly stalePackages: ReadonlySet<string>;
  readonly staleBrowserVersions: ReadonlySet<string>;
}

const scanTargetForStaleReferences = Effect.fnUntraced(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly codexHome: string;
  readonly filePath: string;
  readonly validateJson: boolean;
  readonly windowsAppsDir: string;
}): Effect.fn.Return<ScannedTargetFile | null> {
  const exists = yield* input.fileSystem
    .exists(input.filePath)
    .pipe(Effect.orElseSucceed(() => false));
  if (!exists) return null;
  const original = yield* input.fileSystem
    .readFileString(input.filePath)
    .pipe(Effect.orElseSucceed((): string | null => null));
  if (original === null) return null;

  const stalePackages = new Set<string>();
  const referencedPackages = new Set<string>();
  for (const match of original.matchAll(WINDOWS_APPS_PATH_REFERENCE_PATTERN)) {
    if (match[2]) referencedPackages.add(match[2]);
  }
  for (const pkg of referencedPackages) {
    const pkgDir = input.path.join(input.windowsAppsDir, pkg);
    const pkgExists = yield* input.fileSystem
      .exists(pkgDir)
      .pipe(Effect.orElseSucceed(() => false));
    if (!pkgExists) {
      stalePackages.add(pkg);
    }
  }

  const staleBrowserVersions = new Set<string>();
  const referencedBrowserVersions = new Set<string>();
  for (const match of original.matchAll(BROWSER_SERVICE_REFERENCE_PATTERN)) {
    if (match[2]) referencedBrowserVersions.add(match[2]);
  }
  for (const version of referencedBrowserVersions) {
    if (version === "latest") continue;
    const servicePath = input.path.join(
      input.codexHome,
      "plugins",
      "cache",
      "openai-bundled",
      "browser",
      version,
      "scripts",
      "browser-service.mjs",
    );
    const serviceExists = yield* input.fileSystem
      .exists(servicePath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!serviceExists) {
      staleBrowserVersions.add(version);
    }
  }

  if (stalePackages.size === 0 && staleBrowserVersions.size === 0) return null;
  return {
    filePath: input.filePath,
    validateJson: input.validateJson,
    original,
    stalePackages,
    staleBrowserVersions,
  };
});

const applyScannedTargetRepair = Effect.fn("CodexNativeReplRepair.applyScannedTargetRepair")(
  function* (input: {
    readonly fileSystem: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly codexHome: string;
    readonly target: ScannedTargetFile;
    readonly activeWindowsApp: ActiveCodexWindowsApp | null;
    readonly latestBrowserVersion: string | null;
    readonly backupDir: string;
  }) {
    let updated = input.target.original;

    if (input.activeWindowsApp !== null && input.target.stalePackages.size > 0) {
      const replacementPkg = input.activeWindowsApp.packageFullName;
      updated = updated.replace(
        WINDOWS_APPS_PATH_REFERENCE_PATTERN,
        (fullMatch, prefix: string, oldPkg: string) =>
          input.target.stalePackages.has(oldPkg) ? `${prefix}${replacementPkg}` : fullMatch,
      );
    }

    if (input.latestBrowserVersion !== null && input.target.staleBrowserVersions.size > 0) {
      const latestVersion = input.latestBrowserVersion;
      updated = updated.replace(
        BROWSER_SERVICE_REFERENCE_PATTERN,
        (fullMatch, prefix: string, oldVersion: string, suffix: string) =>
          input.target.staleBrowserVersions.has(oldVersion)
            ? `${prefix}${latestVersion}${suffix}`
            : fullMatch,
      );
    }

    if (updated === input.target.original) return false;
    if (input.target.validateJson && Option.isNone(decodeJsonObject(updated))) {
      return false;
    }

    const relativePath = input.path.relative(input.codexHome, input.target.filePath);
    const backupPath = input.path.join(input.backupDir, relativePath);
    yield* input.fileSystem
      .makeDirectory(input.path.dirname(backupPath), { recursive: true })
      .pipe(Effect.ignore);
    yield* input.fileSystem.writeFileString(backupPath, input.target.original).pipe(Effect.ignore);

    const tmpPath = `${input.target.filePath}.mx-repair-${DateTime.toEpochMillis(yield* DateTime.now)}.tmp`;
    yield* input.fileSystem
      .writeFileString(tmpPath, updated)
      .pipe(
        Effect.andThen(input.fileSystem.rename(tmpPath, input.target.filePath)),
        Effect.ensuring(input.fileSystem.remove(tmpPath, { force: true }).pipe(Effect.ignore)),
      );
    return true;
  },
);

/**
 * Repairs stale WindowsApps `OpenAI.Codex_*` and bundled browser plugin paths in Codex's
 * `config.toml` and `unified-computer-use/*\/.mcp.json` left behind after desktop app updates.
 */
export const repairCodexNativeReplPaths = Effect.fn(
  "CodexNativeReplRepair.repairCodexNativeReplPaths",
)(function* (options: {
  readonly codexHome: string;
  readonly platform?: NodeJS.Platform;
  readonly windowsAppsDir?: string;
  readonly allowAppxFallback?: boolean;
}): Effect.fn.Return<CodexNativeReplRepairResult, never, FileSystem.FileSystem | Path.Path> {
  const platform = options.platform ?? (yield* HostProcess.Platform);
  if (platform !== "win32") {
    return {
      repairedFiles: [],
      activeWindowsApp: null,
      latestBrowserPluginVersion: null,
    };
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const hostEnvironment = yield* HostProcess.Environment;
  const windowsAppsDir =
    options.windowsAppsDir ??
    path.join(hostEnvironment.ProgramFiles || "C:\\Program Files", "WindowsApps");

  const targetDefs: Array<{ readonly filePath: string; readonly validateJson: boolean }> = [
    { filePath: path.join(options.codexHome, "config.toml"), validateJson: false },
  ];
  const cuaPluginRoot = path.join(
    options.codexHome,
    "plugins",
    "cache",
    "openai-bundled",
    "unified-computer-use",
  );
  const cuaVersions = yield* fileSystem
    .readDirectory(cuaPluginRoot)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  for (const versionDir of cuaVersions) {
    targetDefs.push({
      filePath: path.join(cuaPluginRoot, versionDir, ".mcp.json"),
      validateJson: true,
    });
  }

  const staleTargets: Array<ScannedTargetFile> = [];
  for (const target of targetDefs) {
    const scanned = yield* scanTargetForStaleReferences({
      fileSystem,
      path,
      codexHome: options.codexHome,
      filePath: target.filePath,
      validateJson: target.validateJson,
      windowsAppsDir,
    });
    if (scanned !== null) staleTargets.push(scanned);
  }

  // Fast path: skip WindowsApps / Appx discovery completely when all configured paths exist.
  if (staleTargets.length === 0) {
    return {
      repairedFiles: [],
      activeWindowsApp: null,
      latestBrowserPluginVersion: null,
    };
  }

  const needsWindowsApp = staleTargets.some((target) => target.stalePackages.size > 0);
  const needsBrowserVersion = staleTargets.some((target) => target.staleBrowserVersions.size > 0);
  const [activeWindowsApp, latestBrowserPluginVersion] = yield* Effect.all(
    [
      needsWindowsApp
        ? discoverActiveCodexWindowsApp({
            windowsAppsDir,
            ...(options.allowAppxFallback === undefined
              ? {}
              : { allowAppxFallback: options.allowAppxFallback }),
          })
        : Effect.succeed(null),
      needsBrowserVersion
        ? discoverLatestBundledBrowserService(options.codexHome)
        : Effect.succeed(null),
    ],
    { concurrency: "unbounded" },
  );

  if (activeWindowsApp === null && latestBrowserPluginVersion === null) {
    return {
      repairedFiles: [],
      activeWindowsApp: null,
      latestBrowserPluginVersion: null,
    };
  }

  const backupDir = path.join(
    options.codexHome,
    "backups",
    `repl-auto-${formatBackupStamp(yield* DateTime.now)}`,
  );

  const repairedFiles: Array<string> = [];
  for (const target of staleTargets) {
    const repaired = yield* applyScannedTargetRepair({
      fileSystem,
      path,
      codexHome: options.codexHome,
      target,
      activeWindowsApp,
      latestBrowserVersion: latestBrowserPluginVersion,
      backupDir,
    }).pipe(Effect.orElseSucceed(() => false));
    if (repaired) {
      repairedFiles.push(target.filePath);
    }
  }

  return {
    repairedFiles,
    activeWindowsApp,
    latestBrowserPluginVersion,
  };
});

function extractWindowsNamedPipeName(pipePath: string): string | null {
  const trimmed = pipePath.trim();
  const match = /^\\\\\.\\pipe\\(.+)$/i.exec(trimmed);
  return match?.[1]?.trim() || null;
}

/**
 * When `node_repl` is configured for ChatGPT Desktop's native Sky pipe (`SKY_CUA_NATIVE_PIPE=1`)
 * but that pipe is not currently listening, fall back to the official bundled helper transport
 * for this thread without mutating the user's `config.toml`.
 */
export function codexSkyNativePipeConfigOverrides(
  mcpServers: unknown,
  options: {
    readonly platform: NodeJS.Platform;
    readonly availablePipes: ReadonlySet<string> | null;
  },
): Readonly<Record<string, string>> {
  if (options.platform !== "win32") return {};
  if (mcpServers === null || typeof mcpServers !== "object") return {};
  const nodeRepl = Reflect.get(mcpServers, "node_repl");
  if (nodeRepl === null || typeof nodeRepl !== "object") return {};
  const env = Reflect.get(nodeRepl, "env");
  if (env === null || typeof env !== "object") return {};
  if (Reflect.get(env, "SKY_CUA_NATIVE_PIPE") !== "1") return {};
  const pipePath = Reflect.get(env, "SKY_CUA_NATIVE_PIPE_DIRECTORY");
  if (typeof pipePath !== "string") return {};
  const pipeName = extractWindowsNamedPipeName(pipePath);
  if (pipeName === null) return {};
  if (options.availablePipes === null) return {};
  if (options.availablePipes.has(pipeName.toLowerCase())) return {};
  return {
    "mcp_servers.node_repl.env.SKY_CUA_NATIVE_PIPE": "0",
  };
}

export const resolveCodexSkyNativePipeOverrides = Effect.fn(
  "CodexNativeReplRepair.resolveCodexSkyNativePipeOverrides",
)(function* (
  mcpServers: unknown,
): Effect.fn.Return<Readonly<Record<string, string>>, never, FileSystem.FileSystem> {
  const platform = yield* HostProcess.Platform;
  if (platform !== "win32") return {};
  const fileSystem = yield* FileSystem.FileSystem;
  const availablePipes = yield* fileSystem.readDirectory("\\\\.\\pipe\\").pipe(
    Effect.map(
      (entries): ReadonlySet<string> | null => new Set(entries.map((e) => e.toLowerCase())),
    ),
    Effect.orElseSucceed((): ReadonlySet<string> | null => null),
  );
  return codexSkyNativePipeConfigOverrides(mcpServers, { platform, availablePipes });
});

export function codexNativeAutomationAvailability(config: unknown): {
  readonly nativeChrome: boolean;
  readonly nativeComputerUse: boolean;
} {
  if (config === null || typeof config !== "object") {
    return { nativeChrome: false, nativeComputerUse: false };
  }
  const mcpServers = Reflect.get(config, "mcp_servers");
  const nodeRepl =
    mcpServers !== null && typeof mcpServers === "object"
      ? Reflect.get(mcpServers, "node_repl")
      : undefined;
  const nodeReplEnabled =
    nodeRepl !== null &&
    typeof nodeRepl === "object" &&
    typeof Reflect.get(nodeRepl, "command") === "string" &&
    Reflect.get(nodeRepl, "enabled") !== false;

  const plugins = Reflect.get(config, "plugins");
  const pluginEnabled = (key: string): boolean => {
    if (plugins === null || typeof plugins !== "object") return false;
    const entry = Reflect.get(plugins, key);
    return entry !== null && typeof entry === "object" && Reflect.get(entry, "enabled") === true;
  };

  const hasBrowserPlugin =
    pluginEnabled("chrome@openai-bundled") || pluginEnabled("browser@openai-bundled");
  const hasComputerUsePlugin =
    pluginEnabled("computer-use@openai-bundled") ||
    pluginEnabled("unified-computer-use@openai-bundled");

  return {
    nativeChrome: nodeReplEnabled && hasBrowserPlugin,
    nativeComputerUse: nodeReplEnabled || hasComputerUsePlugin,
  };
}
