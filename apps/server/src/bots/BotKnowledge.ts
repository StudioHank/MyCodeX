// @effect-diagnostics nodeBuiltinImport:off -- Native directory entries, link checks and watcher handles are required at this boundary.
// @effect-diagnostics globalTimers:off -- Coalesce native watcher events and cancel the timer synchronously on close.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { BotError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

function validName(name: string) {
  return (
    name === name.trim() &&
    name.toLowerCase() !== "bot.json" &&
    !/^[.~]|[<>:"/\\|?*]|\p{Cc}|^(con|prn|aux|nul|com\d|lpt\d)\./iu.test(name) &&
    !/(^|[._ -])(draft|tmp|temp|bak|草稿|临时)([._ -]|$)/iu.test(name) &&
    /\.(md|txt|sql|json|csv|yaml|yml)$/i.test(name)
  );
}

async function directory(workspace: string, create = false) {
  const dir = NodePath.join(workspace, "knowledge");
  if (!(await NodeFSP.lstat(workspace)).isDirectory()) throw new Error("Invalid workspace");
  if (create) await NodeFSP.mkdir(dir, { recursive: true });
  if (!(await NodeFSP.lstat(dir)).isDirectory()) throw new Error("Invalid knowledge directory");
  return dir;
}

export const listKnowledge = Effect.fn("BotKnowledge.list")(function* (workspace: string) {
  return yield* Effect.tryPromise({
    try: async () => {
      const entries = await NodeFSP.readdir(await directory(workspace), { withFileTypes: true });
      return entries
        .filter((entry) => entry.isFile() && validName(entry.name))
        .map((entry) => entry.name)
        .sort();
    },
    catch: () => new BotError({ message: "Unable to read knowledge." }),
  }).pipe(Effect.orElseSucceed((): string[] => []));
});

export const readKnowledge = Effect.fn("BotKnowledge.read")(function* (
  workspace: string,
  name: string,
  limit: number,
) {
  return yield* Effect.tryPromise({
    try: async () => {
      if (!validName(name)) return "";
      const file = NodePath.join(await directory(workspace), name);
      const stat = await NodeFSP.lstat(file);
      if (!stat.isFile() || stat.nlink !== 1) return "";
      const handle = await NodeFSP.open(file, "r");
      try {
        const actual = await handle.stat();
        if (actual.ino !== stat.ino || actual.dev !== stat.dev) return "";
        const buffer = Buffer.alloc(limit * 4);
        const { bytesRead } = await handle.read(buffer);
        return buffer.toString("utf8", 0, bytesRead).slice(0, limit);
      } finally {
        await handle.close();
      }
    },
    catch: () => new BotError({ message: "Unable to read knowledge." }),
  }).pipe(Effect.orElseSucceed(() => ""));
});

export const changeKnowledge = Effect.fn("BotKnowledge.change")(function* (
  workspace: string,
  name: string,
  content: string | null,
  expected?: string | null,
) {
  if (!validName(name))
    return yield* new BotError({
      message: "Use a plain knowledge file name (.md, .txt, .sql, .json, .csv, .yaml or .yml).",
    });
  yield* Effect.tryPromise({
    try: async () => {
      const dir = await directory(workspace, content !== null);
      const file = NodePath.join(dir, name);
      const stat = await NodeFSP.lstat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      });
      if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error("Invalid file");
      if (
        expected !== undefined &&
        (stat ? await NodeFSP.readFile(file, "utf8") : null) !== expected
      )
        throw new Error("Document changed");
      if (content === null) {
        if (stat) await NodeFSP.unlink(file);
        return;
      }
      const temp = NodePath.join(dir, "." + NodeCrypto.randomUUID() + ".tmp");
      try {
        await NodeFSP.writeFile(temp, content, { flag: "wx" });
        await NodeFSP.rename(temp, file);
      } finally {
        await NodeFSP.unlink(temp).catch(() => undefined);
      }
    },
    catch: () =>
      new BotError({
        message:
          "Could not update knowledge. Check for external changes, links or file permissions.",
      }),
  });
});

export function watchKnowledge(workspace: string, notify: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let files: NodeFS.FSWatcher | undefined;
  let parent: NodeFS.FSWatcher | undefined;
  let closed = false;
  const changed = () => {
    if (closed || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      notify();
    }, 80);
  };
  const attach = async (create = false) => {
    files?.close();
    files = undefined;
    try {
      const dir = await directory(workspace, create);
      if (closed || files) return;
      files = NodeFS.watch(dir, { persistent: false }, (event, name) => {
        if (event === "rename" && (!name || validName(name))) changed();
      });
      files.on("error", changed);
    } catch {
      changed();
    }
  };
  try {
    parent = NodeFS.watch(workspace, { persistent: false }, (event, name) => {
      if (event === "rename" && (!name || name === "knowledge")) {
        void attach();
        changed();
      }
    });
    parent.on("error", changed);
  } catch {
    changed();
  }
  const ready = attach(true);
  return {
    ready,
    close: () => {
      closed = true;
      clearTimeout(timer);
      files?.close();
      parent?.close();
    },
  };
}
