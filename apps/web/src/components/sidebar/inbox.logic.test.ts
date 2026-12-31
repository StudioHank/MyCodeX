import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { partitionInboxThreads } from "./inbox.logic";

function makeThread(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("local"),
    projectId: ProjectId.make("proj-1"),
    title: `Thread ${id}`,
    modelSelection: {
      instanceId: "inst-1" as EnvironmentThreadShell["modelSelection"]["instanceId"],
      provider: "codex",
      model: "gpt-5",
    },
    providerInstanceId: "inst-1" as EnvironmentThreadShell["providerInstanceId"],
    interactionMode: "default",
    runtimeMode: "full-access",
    branch: null,
    worktreePath: null,
    createdAt: "2026-12-30T08:00:00.000Z",
    updatedAt: "2026-12-30T09:00:00.000Z",
    lastVisitedAt: "2026-12-30T08:00:00.000Z",
    latestUserMessageAt: "2026-12-30T08:30:00.000Z",
    latestRun: null,
    runtime: null,
    archivedAt: null,
    deletedAt: null,
    pinnedAt: null,
    settledAt: null,
    settledOverride: null,
    snoozedAt: null,
    snoozedUntil: null,
    unsettledAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...overrides,
  } as EnvironmentThreadShell;
}

describe("partitionInboxThreads", () => {
  it("groups threads into 4 deduplicated priority buckets ordered approval -> running -> failed -> unread", () => {
    const approvalThread = makeThread("t-approval", {
      hasPendingApprovals: true,
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: "inst-1" as EnvironmentThreadShell["providerInstanceId"],
        providerName: null,
        lastError: "old error",
        updatedAt: "2026-12-30T09:10:00.000Z",
      },
      updatedAt: "2026-12-30T09:10:00.000Z",
    });
    const runningThread = makeThread("t-running", {
      runtime: {
        status: "running",
        activeRunId: "run-1" as NonNullable<EnvironmentThreadShell["runtime"]>["activeRunId"],
        providerInstanceId: "inst-1" as EnvironmentThreadShell["providerInstanceId"],
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-30T09:20:00.000Z",
      },
      updatedAt: "2026-12-30T09:20:00.000Z",
    });
    const failedThread = makeThread("t-failed", {
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: "inst-1" as EnvironmentThreadShell["providerInstanceId"],
        providerName: null,
        lastError: "Command exited with code 1",
        updatedAt: "2026-12-30T09:05:00.000Z",
      },
      updatedAt: "2026-12-30T09:05:00.000Z",
    });
    const unreadThread = makeThread("t-unread", {
      lastVisitedAt: "2026-12-30T08:00:00.000Z",
      latestRun: {
        runId: "run-done" as NonNullable<EnvironmentThreadShell["latestRun"]>["runId"],
        status: "completed",
        requestedAt: "2026-12-30T08:50:00.000Z",
        completedAt: "2026-12-30T09:00:00.000Z",
        error: null,
      } as EnvironmentThreadShell["latestRun"],
      runtime: {
        status: "ready",
        activeRunId: null,
        providerInstanceId: "inst-1" as EnvironmentThreadShell["providerInstanceId"],
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-30T09:00:00.000Z",
      },
    });
    const duplicateApproval = makeThread("t-approval", {
      hasPendingApprovals: true,
    });
    const idleReadThread = makeThread("t-idle", {
      lastVisitedAt: "2026-12-30T10:00:00.000Z",
    });

    const result = partitionInboxThreads(
      [
        unreadThread,
        failedThread,
        runningThread,
        approvalThread,
        duplicateApproval,
        idleReadThread,
      ],
      {},
    );

    expect(result.counts).toEqual({
      all: 4,
      approval: 1,
      running: 1,
      failed: 1,
      unread: 1,
    });
    expect(result.entries.map((entry) => [entry.bucket, entry.thread.id])).toEqual([
      ["approval", "t-approval"],
      ["running", "t-running"],
      ["failed", "t-failed"],
      ["unread", "t-unread"],
    ]);
  });

  it("drops unread thread once marked visited in localLastVisitedAt on legacy servers", () => {
    const unreadThread = makeThread("t-unread-2", {
      lastVisitedAt: undefined,
      latestRun: {
        runId: "run-2" as NonNullable<EnvironmentThreadShell["latestRun"]>["runId"],
        status: "completed",
        requestedAt: "2026-12-30T08:50:00.000Z",
        completedAt: "2026-12-30T09:00:00.000Z",
        error: null,
      } as EnvironmentThreadShell["latestRun"],
      runtime: {
        status: "ready",
        activeRunId: null,
        providerInstanceId: "inst-1" as EnvironmentThreadShell["providerInstanceId"],
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-30T09:00:00.000Z",
      },
    });

    const result = partitionInboxThreads([unreadThread], {
      "local:t-unread-2": "2026-12-30T09:05:00.000Z",
    });

    expect(result.counts.all).toBe(0);
    expect(result.entries).toEqual([]);
  });
});
