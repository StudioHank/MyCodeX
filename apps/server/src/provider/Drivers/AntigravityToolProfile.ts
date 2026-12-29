import { mcpServerVariableRecord } from "@t3tools/contracts";
import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Read symlink metadata and create Windows junctions at the same boundary.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The profile operation uses Node's Windows junction paths.
import * as NodePath from "node:path";
import { readNativeToolConfig } from "../../mcp/AgentToolsManagement.ts";
import { entriesIfPresent, listManagedSkills, readSkillMetadata } from "../../mcp/ManagedSkills.ts";

function normalizeComparablePath(value: string, platform: NodeJS.Platform): string {
  const trimmed = value.trim();
  if (platform !== "win32") return trimmed;
  const slashed = trimmed.replaceAll("\\", "/");
  return /^[A-Za-z]:\//.test(slashed) ? slashed.toLowerCase() : slashed;
}

const WINDOWS_EXECUTABLE_SUFFIX = /\.(?:exe|cmd|bat)$/i;

function isBareCommand(command: string, platform: NodeJS.Platform): boolean {
  const trimmed = command.trim();
  if (platform === "win32") {
    return !trimmed.includes("/") && !trimmed.includes("\\") && !/^[A-Za-z]:/.test(trimmed);
  }
  return !trimmed.includes("/");
}

function commandStem(command: string, platform: NodeJS.Platform): string {
  const normalized = normalizeComparablePath(command, platform);
  const base =
    platform === "win32"
      ? normalized.slice(normalized.lastIndexOf("/") + 1).toLowerCase()
      : normalized.slice(normalized.lastIndexOf("/") + 1);
  return platform === "win32" ? base.replace(WINDOWS_EXECUTABLE_SUFFIX, "") : base;
}

function normalizeEntries(entries: ReadonlyArray<readonly [string, string]>) {
  return [...entries].sort(([left], [right]) => left.localeCompare(right));
}

interface TransportMatchKeys {
  readonly exact: string;
  readonly bareAlias?: string;
  readonly pathAlias?: string;
}

function stdioMatchKeys(
  input: {
    readonly command: string;
    readonly args: ReadonlyArray<string>;
    readonly env: ReadonlyArray<readonly [string, string]>;
    readonly cwd?: string | undefined;
  },
  platform: NodeJS.Platform,
): TransportMatchKeys {
  const rest = {
    type: "stdio",
    args: input.args.map((arg) => normalizeComparablePath(arg, platform)),
    env: normalizeEntries(input.env),
    ...(input.cwd === undefined || !input.cwd.trim()
      ? {}
      : { cwd: normalizeComparablePath(input.cwd, platform) }),
  };
  const command = normalizeComparablePath(input.command, platform);
  const exact = JSON.stringify({ ...rest, command });
  if (platform !== "win32") return { exact };
  const alias = JSON.stringify({ ...rest, commandStem: commandStem(input.command, platform) });
  return isBareCommand(input.command, platform)
    ? { exact, bareAlias: alias }
    : { exact, pathAlias: alias };
}

function transportMatchKeys(
  transport: McpProviderSessionTools["servers"][number]["transport"],
  platform: NodeJS.Platform,
): TransportMatchKeys {
  if (transport.type === "stdio") {
    return stdioMatchKeys(
      {
        command: transport.command,
        args: transport.args,
        env: Object.entries(mcpServerVariableRecord(transport.env)),
        cwd: transport.cwd,
      },
      platform,
    );
  }
  return {
    exact: JSON.stringify({
      type: "http",
      url: transport.url,
      headers: normalizeEntries(Object.entries(mcpServerVariableRecord(transport.headers))),
    }),
  };
}

function nativeTransportMatchKeys(
  raw: unknown,
  platform: NodeJS.Platform,
): TransportMatchKeys | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const data = raw as Record<string, unknown>;
  if (typeof data.command === "string" && data.command.trim()) {
    const rawArgs = data.args;
    if (
      rawArgs !== undefined &&
      (!Array.isArray(rawArgs) || rawArgs.some((arg) => typeof arg !== "string"))
    ) {
      return undefined;
    }
    const env =
      typeof data.env === "object" && data.env !== null && !Array.isArray(data.env)
        ? Object.entries(data.env).flatMap(([key, value]) =>
            typeof value === "string" ? [[key, value] as const] : [],
          )
        : [];
    return stdioMatchKeys(
      {
        command: data.command,
        args: rawArgs ?? [],
        env,
        cwd: typeof data.cwd === "string" ? data.cwd : undefined,
      },
      platform,
    );
  }
  const url = data.url ?? data.httpUrl ?? data.serverUrl;
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    const rawHeaders = data.headers ?? data.http_headers;
    const headers =
      typeof rawHeaders === "object" && rawHeaders !== null && !Array.isArray(rawHeaders)
        ? Object.entries(rawHeaders).flatMap(([key, value]) =>
            typeof value === "string" ? [[key, value] as const] : [],
          )
        : [];
    return {
      exact: JSON.stringify({
        type: "http",
        url,
        headers: normalizeEntries(headers),
      }),
    };
  }
  return undefined;
}

class TransportSignatureSet {
  private readonly exact = new Set<string>();
  private readonly bareAliases = new Set<string>();
  private readonly pathAliases = new Set<string>();

  has(keys: TransportMatchKeys): boolean {
    if (this.exact.has(keys.exact)) return true;
    // Match bare names (e.g. `node`) against explicit paths (e.g. `D:/nodejs/node.exe`),
    // while keeping two distinct explicit paths separate.
    if (keys.pathAlias !== undefined && this.bareAliases.has(keys.pathAlias)) return true;
    if (keys.bareAlias !== undefined && this.pathAliases.has(keys.bareAlias)) return true;
    return false;
  }

  add(keys: TransportMatchKeys): void {
    this.exact.add(keys.exact);
    if (keys.bareAlias !== undefined) this.bareAliases.add(keys.bareAlias);
    if (keys.pathAlias !== undefined) this.pathAliases.add(keys.pathAlias);
  }
}

async function copyProfileEntries(
  from: string,
  to: string,
  omit: ReadonlySet<string>,
  linkType: "junction" | "dir",
) {
  await NodeFSP.mkdir(to, { recursive: true, mode: 0o700 });
  for (const { name } of await entriesIfPresent(from)) {
    if (omit.has(name) || name.startsWith(".t3-")) continue;
    const source = NodePath.join(from, name);
    const target = NodePath.join(to, name);
    const info = await NodeFSP.stat(source).catch(() => undefined);
    if (info?.isDirectory()) {
      await NodeFSP.symlink(source, target, linkType);
    } else if (info?.isFile()) {
      await NodeFSP.copyFile(source, target);
    }
  }
}

async function skillFolderName(directory: string, fallback: string) {
  try {
    const file = NodePath.join(directory, "SKILL.md");
    if ((await NodeFSP.stat(file)).size <= 1_000_000)
      return readSkillMetadata(await NodeFSP.readFile(file, "utf8")).name;
  } catch {
    return fallback.toLowerCase();
  }
  return fallback.toLowerCase();
}

const scopedProfiles = ".t3-tool-profiles";
const OWNER_PID_FILE = ".owner-pid";

function defaultIsProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export async function pruneOrphanedAntigravityToolProfiles(
  profilesDirectory: string,
  options?: {
    readonly isProcessAlive?: (pid: number) => boolean;
    readonly excludeDirectory?: string;
    readonly reapLegacyBeforeMs?: number;
  },
): Promise<ReadonlyArray<string>> {
  const isAlive = options?.isProcessAlive ?? defaultIsProcessAlive;
  const exclude =
    options?.excludeDirectory === undefined
      ? undefined
      : NodePath.resolve(options.excludeDirectory);
  const removed: string[] = [];
  for (const entry of await entriesIfPresent(profilesDirectory)) {
    if (!entry.name.startsWith("session-") || !entry.isDirectory()) continue;
    const candidate = NodePath.join(profilesDirectory, entry.name);
    if (exclude !== undefined && NodePath.resolve(candidate) === exclude) continue;
    const ownerFile = NodePath.join(candidate, OWNER_PID_FILE);
    let shouldRemove = false;
    try {
      const parsed = JSON.parse(await NodeFSP.readFile(ownerFile, "utf8")) as {
        readonly pid?: unknown;
      };
      if (typeof parsed.pid === "number" && Number.isInteger(parsed.pid) && parsed.pid > 0) {
        shouldRemove = !isAlive(parsed.pid);
      }
    } catch {
      if (options?.reapLegacyBeforeMs !== undefined) {
        const info = await NodeFSP.stat(candidate).catch(() => undefined);
        if (info !== undefined && info.mtimeMs < options.reapLegacyBeforeMs) {
          shouldRemove = true;
        }
      }
    }
    if (!shouldRemove) continue;
    try {
      await removeAntigravityToolProfile(candidate);
      removed.push(candidate);
    } catch {
      // Ignore busy/locked directories; a later session launch retries cleanup.
    }
  }
  return removed;
}

export async function createAntigravityToolProfile(input: {
  readonly profile: string;
  readonly managedSkillsRoot: string;
  readonly tools: McpProviderSessionTools;
  readonly platform: NodeJS.Platform;
}): Promise<string | undefined> {
  const { profile, tools } = input;
  const copyEntries = (from: string, to: string, omit: ReadonlySet<string>) =>
    copyProfileEntries(from, to, omit, input.platform === "win32" ? "junction" : "dir");
  const managed = await listManagedSkills(input.managedSkillsRoot);
  if (
    !tools.ignoreExternal &&
    !tools.servers.length &&
    !tools.managedMcpNames?.length &&
    !tools.disabledSkills.length &&
    !managed.length
  )
    return;
  const profiles = NodePath.join(profile, scopedProfiles);
  await NodeFSP.mkdir(profiles, { recursive: true, mode: 0o700 });
  const scope = await NodeFSP.mkdtemp(NodePath.join(profiles, "session-"));
  try {
    await NodeFSP.writeFile(
      NodePath.join(scope, OWNER_PID_FILE),
      JSON.stringify({ pid: process.pid }),
      { mode: 0o600 },
    );
    await pruneOrphanedAntigravityToolProfiles(profiles, { excludeDirectory: scope }).catch(
      () => undefined,
    );
    // Share the existing ACP sign-in and session history, while this process reads its own tool files.
    await copyEntries(profile, scope, new Set(["config", "antigravity-cli", scopedProfiles]));
    const config = NodePath.join(profile, "config");
    const scopedConfig = NodePath.join(scope, "config");
    await copyEntries(
      config,
      scopedConfig,
      new Set([
        "mcp_config.json",
        "skills.json",
        "skills",
        ...(tools.ignoreExternal ? ["plugins"] : []),
      ]),
    );
    const cli = NodePath.join(profile, "antigravity-cli");
    await copyEntries(cli, NodePath.join(scope, "antigravity-cli"), new Set(["skills"]));

    const taken = new Set([
      ...(tools.managedMcpNames ?? []).map((name) => name.toLowerCase()),
      ...tools.servers.map((server) => server.name.toLowerCase()),
    ]);
    const seenSignatures = new TransportSignatureSet();
    for (const server of tools.servers) {
      seenSignatures.add(transportMatchKeys(server.transport, input.platform));
    }
    const native = tools.ignoreExternal
      ? {}
      : await readNativeToolConfig(NodePath.join(config, "mcp_config.json"));
    const mcpServers = Object.fromEntries(
      Object.entries(native).filter(([name, raw]) => {
        if (taken.has(name.toLowerCase())) return false;
        const keys = nativeTransportMatchKeys(raw, input.platform);
        if (keys === undefined) return true;
        if (seenSignatures.has(keys)) return false;
        seenSignatures.add(keys);
        return true;
      }),
    );
    await NodeFSP.writeFile(
      NodePath.join(scopedConfig, "mcp_config.json"),
      JSON.stringify({ mcpServers }),
      {
        mode: 0o600,
      },
    );

    const disabled = new Set(tools.disabledSkills.map((name) => name.toLowerCase()));
    const excluded = new Set([...disabled, ...managed.map(({ name }) => name)]);
    const entries = managed
      .filter(({ name }) => !disabled.has(name))
      .map(({ name }) => ({
        path: NodePath.join(input.managedSkillsRoot, name),
      }));
    if (!tools.ignoreExternal) {
      for (const root of [NodePath.join(config, "skills"), NodePath.join(cli, "skills")]) {
        for (const { name } of await entriesIfPresent(root)) {
          const directory = NodePath.join(root, name);
          if (name.startsWith(".") || excluded.has(name.toLowerCase())) continue;
          if (excluded.has(await skillFolderName(directory, name))) continue;
          entries.push({ path: directory });
        }
      }
    }
    const skillsConfig = NodePath.join(config, "skills.json");
    const inherits =
      !tools.ignoreExternal &&
      (await NodeFSP.stat(skillsConfig).then(
        (info) => info.isFile(),
        () => false,
      ))
        ? [{ path: skillsConfig, exclude: [...excluded] }]
        : [];
    await NodeFSP.writeFile(
      NodePath.join(scopedConfig, "skills.json"),
      JSON.stringify({ entries, inherits }),
      { mode: 0o600 },
    );
    return scope;
  } catch (error) {
    await removeAntigravityToolProfile(scope);
    throw error;
  }
}

export function removeAntigravityToolProfile(scope: string | undefined) {
  return scope === undefined
    ? Promise.resolve()
    : NodeFSP.rm(scope, { recursive: true, force: true });
}

const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:[\\/]/;
const SESSION_ONLY_CONFIG_PATHS = ["config/mcp_config.json", "config/skills.json"] as const;
const MAX_SESSION_ONLY_CONFIG_LENGTH = Math.max(
  ...SESSION_ONLY_CONFIG_PATHS.map((entry) => entry.length),
);
const PATH_DELIMITER = /[\\/\s"'`()[\]<>]/;

function normalizeSlashes(value: string): string {
  return value.replaceAll("\\", "/").replace(/\/+$/, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isValidLeadingBoundary(text: string, index: number, isWindowsDrive: boolean): boolean {
  if (index === 0) return true;
  if (isWindowsDrive) {
    return !/[A-Za-z0-9_]/.test(text[index - 1]!);
  }
  if (text.slice(0, index).endsWith("file://")) return true;
  return !/[A-Za-z0-9_.\-/]/.test(text[index - 1]!);
}

export interface AntigravityToolProfilePathRewriter {
  readonly rewriteText: (text: string) => string;
  readonly rewriteChunk: (key: string, chunk: string) => string;
  readonly flush: (key?: string) => ReadonlyArray<{ readonly key: string; readonly text: string }>;
}

/**
 * Rewrites paths emitted through a session-scoped `.t3-tool-profiles/session-*`
 * junction back to the persistent `GEMINI_HOME` profile directory so links stay
 * valid after the session exits. Session-only config files are left untouched.
 */
export function createAntigravityToolProfilePathRewriter(input: {
  readonly profile: string;
  readonly toolProfile: string | undefined;
}): AntigravityToolProfilePathRewriter | undefined {
  if (input.toolProfile === undefined) return undefined;
  const normalizedProfile = normalizeSlashes(input.profile);
  const normalizedToolProfile = normalizeSlashes(input.toolProfile);
  if (normalizedProfile.length === 0 || normalizedToolProfile.length === 0) return undefined;
  const isWindowsDrive = WINDOWS_DRIVE_PREFIX.test(normalizedToolProfile);
  const compare = (value: string) => (isWindowsDrive ? value.toLowerCase() : value);
  const compToolProfile = compare(normalizedToolProfile);
  if (compare(normalizedProfile) === compToolProfile) return undefined;

  const backslashProfile = normalizedProfile.replaceAll("/", "\\");
  const patternBody = normalizedToolProfile.split("/").map(escapeRegExp).join("[\\\\/]");
  const pattern = new RegExp(`${patternBody}(?=[\\\\/])`, isWindowsDrive ? "gi" : "g");
  const maxHold = normalizedToolProfile.length + 1 + MAX_SESSION_ONLY_CONFIG_LENGTH;
  const pending = new Map<string, string>();

  const isSessionOnlyConfigSuffix = (afterSeparator: string): boolean => {
    const candidate = compare(afterSeparator.replaceAll("\\", "/"));
    return SESSION_ONLY_CONFIG_PATHS.some((entry) => {
      if (!candidate.startsWith(entry)) return false;
      return candidate.length === entry.length || PATH_DELIMITER.test(candidate[entry.length]!);
    });
  };

  const rewriteText = (text: string): string => {
    if (text.length <= normalizedToolProfile.length) return text;
    return text.replace(pattern, (match, offset: number) => {
      if (!isValidLeadingBoundary(text, offset, isWindowsDrive)) return match;
      const trailingSeparator = text[offset + match.length];
      if (trailingSeparator !== "/" && trailingSeparator !== "\\") return match;
      const afterSeparator = text.slice(
        offset + match.length + 1,
        offset + match.length + 2 + MAX_SESSION_ONLY_CONFIG_LENGTH,
      );
      if (isSessionOnlyConfigSuffix(afterSeparator)) return match;
      return trailingSeparator === "\\" ? backslashProfile : normalizedProfile;
    });
  };

  const findPartialMatchStart = (text: string): number => {
    const from = Math.max(0, text.length - maxHold);
    for (let index = from; index < text.length; index += 1) {
      if (!isValidLeadingBoundary(text, index, isWindowsDrive)) continue;
      const suffix = compare(text.slice(index).replaceAll("\\", "/"));
      if (compToolProfile.startsWith(suffix)) return index;
      if (suffix.startsWith(`${compToolProfile}/`)) {
        const sub = suffix.slice(compToolProfile.length + 1);
        if (SESSION_ONLY_CONFIG_PATHS.some((entry) => entry.startsWith(sub))) {
          return index;
        }
      }
    }
    return -1;
  };

  const rewriteChunk = (key: string, chunk: string): string => {
    const combined = (pending.get(key) ?? "") + chunk;
    const holdAt = findPartialMatchStart(combined);
    if (holdAt === -1) {
      pending.delete(key);
      return rewriteText(combined);
    }
    pending.set(key, combined.slice(holdAt));
    return holdAt === 0 ? "" : rewriteText(combined.slice(0, holdAt));
  };

  const flush = (key?: string): ReadonlyArray<{ readonly key: string; readonly text: string }> => {
    if (key !== undefined) {
      const text = pending.get(key);
      if (text === undefined) return [];
      pending.delete(key);
      return [{ key, text: rewriteText(text) }];
    }
    if (pending.size === 0) return [];
    const entries = [...pending.entries()].map(([entryKey, text]) => ({
      key: entryKey,
      text: rewriteText(text),
    }));
    pending.clear();
    return entries;
  };

  return { rewriteText, rewriteChunk, flush };
}
