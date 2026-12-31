import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { toSortableTimestamp } from "@t3tools/client-runtime/state/thread-sort";

import { resolveSidebarBellFilterTier, resolveThreadLastVisitedAt } from "../Sidebar.logic";

export type InboxBucket = "approval" | "running" | "failed" | "unread";

export interface InboxEntry<T extends EnvironmentThreadShell = EnvironmentThreadShell> {
  readonly key: string;
  readonly bucket: InboxBucket;
  readonly thread: T;
  readonly activityMs: number;
  readonly updatedAtIso: string | null;
}

export interface PartitionedInbox<T extends EnvironmentThreadShell = EnvironmentThreadShell> {
  readonly entries: readonly InboxEntry<T>[];
  readonly counts: Readonly<Record<InboxBucket | "all", number>>;
}

const INBOX_BUCKET_ORDER: Readonly<Record<InboxBucket, number>> = {
  approval: 0,
  running: 1,
  failed: 2,
  unread: 3,
};

function resolveInboxActivityIso(thread: EnvironmentThreadShell): string | null {
  return (
    thread.latestRun?.completedAt ??
    thread.latestRun?.requestedAt ??
    thread.latestUserMessageAt ??
    thread.updatedAt ??
    null
  );
}

/**
 * Deduplicated 4-tier Inbox aggregation across all projects and environments.
 * Each thread appears in exactly one bucket according to its highest-priority state.
 */
export function partitionInboxThreads<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  localLastVisitedAt: Readonly<Record<string, string | undefined>>,
): PartitionedInbox<T> {
  const seenKeys = new Set<string>();
  const entries: InboxEntry<T>[] = [];
  let approval = 0;
  let running = 0;
  let failed = 0;
  let unread = 0;

  for (const thread of threads) {
    const key = `${thread.environmentId}:${thread.id}`;
    if (seenKeys.has(key)) continue;
    const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt[key]);
    const tier = resolveSidebarBellFilterTier({ ...thread, lastVisitedAt });
    if (tier === null) continue;

    seenKeys.add(key);
    let bucket: InboxBucket;
    if (tier === "action") {
      bucket = "approval";
      approval += 1;
    } else if (tier === "failed") {
      bucket = "failed";
      failed += 1;
    } else if (tier === "unread") {
      bucket = "unread";
      unread += 1;
    } else {
      bucket = "running";
      running += 1;
    }

    const updatedAtIso = resolveInboxActivityIso(thread);
    entries.push({
      key,
      bucket,
      thread,
      activityMs: toSortableTimestamp(updatedAtIso ?? undefined) ?? Number.NEGATIVE_INFINITY,
      updatedAtIso,
    });
  }

  entries.sort(
    (left, right) =>
      INBOX_BUCKET_ORDER[left.bucket] - INBOX_BUCKET_ORDER[right.bucket] ||
      right.activityMs - left.activityMs ||
      left.thread.id.localeCompare(right.thread.id),
  );

  return {
    entries,
    counts: {
      all: entries.length,
      approval,
      running,
      failed,
      unread,
    },
  };
}
