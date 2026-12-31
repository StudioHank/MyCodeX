import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CheckCheckIcon, InboxIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { ScrollArea } from "../ui/scroll-area";
import { partitionInboxThreads, type InboxBucket } from "./inbox.logic";

type InboxFilter = "all" | InboxBucket;

interface SidebarInboxDialogProps {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly localLastVisitedAt: Readonly<Record<string, string | undefined>>;
  readonly projectDisplayNameByKey: ReadonlyMap<string, string>;
  readonly onSelectThread: (threadRef: ScopedThreadRef) => void;
  readonly onMarkThreadsRead: (threadKeys: readonly string[], visitedAt: string) => void;
}

const BUCKET_DOT_CLASS: Readonly<Record<InboxBucket, string>> = {
  approval: "bg-attention-dot animate-status-pulse",
  running: "bg-info animate-status-pulse",
  failed: "bg-destructive",
  unread: "bg-primary",
};

export function SidebarInboxTrigger({
  threads,
  localLastVisitedAt,
  projectDisplayNameByKey,
  onSelectThread,
  onMarkThreadsRead,
}: SidebarInboxDialogProps) {
  const gt = useGT();
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<InboxFilter>("all");

  const partitioned = partitionInboxThreads(threads, localLastVisitedAt);
  const visibleEntries =
    filter === "all"
      ? partitioned.entries
      : partitioned.entries.filter((entry) => entry.bucket === filter);

  const bucketLabel = (bucket: InboxBucket) => {
    switch (bucket) {
      case "approval":
        return gt("Needs approval");
      case "running":
        return gt("Running");
      case "failed":
        return gt("Failed");
      case "unread":
        return gt("Unread");
    }
  };

  const filters: readonly { readonly id: InboxFilter; readonly label: string }[] = [
    { id: "all", label: gt("All") },
    { id: "approval", label: gt("Needs approval") },
    { id: "running", label: gt("Running") },
    { id: "failed", label: gt("Failed") },
    { id: "unread", label: gt("Unread") },
  ];

  const handleMarkAllRead = () => {
    const unreadEntries = partitioned.entries.filter((entry) => entry.bucket === "unread");
    if (unreadEntries.length === 0) return;
    const visitedAt = new Date().toISOString();
    onMarkThreadsRead(
      unreadEntries.map((entry) =>
        scopedThreadKey(scopeThreadRef(entry.thread.environmentId, entry.thread.id)),
      ),
      visitedAt,
    );
    for (const entry of unreadEntries) {
      void visitThread({
        environmentId: entry.thread.environmentId,
        input: { threadId: entry.thread.id, visitedAt },
      });
    }
  };

  const hasUrgent = partitioned.counts.approval > 0;
  const hasFailed = partitioned.counts.failed > 0;

  return (
    <>
      <button
        type="button"
        data-slot="sidebar-inbox-trigger"
        onClick={() => setOpen(true)}
        className={cn(
          "mb-1 flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          hasUrgent
            ? "bg-primary-tint text-primary-tint-foreground hover:bg-primary-tint-hover"
            : "text-sidebar-foreground hover:bg-sidebar-row-hover",
        )}
      >
        <InboxIcon className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">{gt("Inbox")}</span>
        <span className="flex shrink-0 items-center gap-1 tabular-nums">
          {partitioned.counts.approval > 0 ? (
            <Badge variant="attention" size="sm">
              {partitioned.counts.approval}
            </Badge>
          ) : null}
          {partitioned.counts.failed > 0 ? (
            <Badge variant="error" size="sm">
              {partitioned.counts.failed}
            </Badge>
          ) : null}
          {!hasUrgent && !hasFailed && partitioned.counts.all > 0 ? (
            <span className="text-2xs font-medium text-sidebar-muted-foreground tabular-nums">
              {partitioned.counts.all}
            </span>
          ) : null}
        </span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup
          className="flex max-h-[min(38rem,calc(100svh-4rem))] w-[min(40rem,calc(100vw-2rem))] flex-col"
          data-slot="sidebar-inbox-dialog"
        >
          <DialogHeader>
            <DialogTitle>
              <span className="inline-flex items-center gap-2">
                <InboxIcon className="size-4 text-muted-foreground" />
                <span>
                  <T>Inbox</T>
                </span>
                {partitioned.counts.all > 0 ? (
                  <span className="tabular-nums">
                    <Badge variant="secondary" size="sm">
                      {partitioned.counts.all}
                    </Badge>
                  </span>
                ) : null}
              </span>
            </DialogTitle>
            <DialogDescription>
              <T>Aggregated across projects by priority: approvals, running, failed, unread.</T>
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-1 border-b border-border-decorative px-5 pb-3">
            {filters.map((item) => {
              const count = partitioned.counts[item.id];
              const selected = filter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setFilter(item.id)}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    selected
                      ? "border-primary-tint-foreground/25 bg-primary-tint text-primary-tint-foreground"
                      : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <span>{item.label}</span>
                  <span className="text-2xs tabular-nums text-secondary-label">{count}</span>
                </button>
              );
            })}
          </div>

          <ScrollArea className="min-h-0 flex-1">
            {visibleEntries.length === 0 ? (
              <Empty size="compact">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <InboxIcon />
                  </EmptyMedia>
                  <EmptyTitle>
                    <T>All clear</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    <T>No threads match this filter right now.</T>
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="divide-y divide-border-decorative px-2 py-2">
                {visibleEntries.map((entry) => {
                  const projectName =
                    projectDisplayNameByKey.get(
                      `${entry.thread.environmentId}:${entry.thread.projectId}`,
                    ) ?? null;
                  const timeLabel = entry.updatedAtIso
                    ? new Date(entry.updatedAtIso).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : null;
                  return (
                    <li key={entry.key}>
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onSelectThread(
                            scopeThreadRef(entry.thread.environmentId, entry.thread.id),
                          );
                        }}
                        className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "mt-1.5 size-1.5 shrink-0 rounded-full",
                            BUCKET_DOT_CLASS[entry.bucket],
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0 flex-1 truncate text-compact font-medium text-foreground">
                              {entry.thread.title || gt("Untitled thread")}
                            </span>
                            {timeLabel ? (
                              <span className="shrink-0 text-2xs text-secondary-label tabular-nums">
                                {timeLabel}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            <span className="font-medium">{bucketLabel(entry.bucket)}</span>
                            {projectName ? (
                              <>
                                <span aria-hidden className="text-secondary-label">
                                  ·
                                </span>
                                <span className="truncate">{projectName}</span>
                              </>
                            ) : null}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </ScrollArea>

          <DialogFooter variant="default">
            <div className="flex w-full items-center justify-between gap-2">
              <Button
                size="xs"
                variant="ghost"
                disabled={partitioned.counts.unread === 0}
                onClick={handleMarkAllRead}
              >
                <CheckCheckIcon className="size-3.5" />
                <T>Mark all read</T>
              </Button>
              <Button size="xs" variant="outline" onClick={() => setOpen(false)}>
                <T>Close</T>
              </Button>
            </div>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
