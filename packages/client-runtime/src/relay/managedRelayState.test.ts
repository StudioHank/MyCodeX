import { EnvironmentId } from "@t3tools/contracts";
import { type RelayClientEnvironmentRecord } from "@t3tools/contracts/relay";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, vi } from "vite-plus/test";

import * as ManagedRelay from "./managedRelay.ts";
import {
  createManagedRelayQueryManager,
  createManagedRelaySession,
  deregisterManagedRelayEnvironment,
  ManagedRelaySessionError,
  managedRelaySessionAtom,
  setManagedRelaySession,
} from "./managedRelayState.ts";

let registry = AtomRegistry.make();

const environment = {
  environmentId: EnvironmentId.make("environment-1"),
  label: "Main environment",
  endpoint: {
    httpBaseUrl: "https://environment.example.test",
    wsBaseUrl: "wss://environment.example.test",
    providerKind: "cloudflare_tunnel",
  },
  linkedAt: "2026-06-01T00:00:00.000Z",
} satisfies RelayClientEnvironmentRecord;

function resetRegistry() {
  registry.dispose();
  registry = AtomRegistry.make();
}

function createClient(overrides?: Partial<ManagedRelay.ManagedRelayClient["Service"]>) {
  return ManagedRelay.ManagedRelayClient.of({
    relayUrl: "https://relay.example.test",
    listEnvironments: () => Effect.succeed([environment]),
    createEnvironmentLinkChallenge: () => Effect.die("unused"),
    linkEnvironment: () => Effect.die("unused"),
    unlinkEnvironment: () => Effect.die("unused"),
    getT3ChatLink: () => Effect.die("unused"),
    createT3ChatLinkRequest: () => Effect.die("unused"),
    unlinkT3Chat: () => Effect.die("unused"),
    getEnvironmentStatus: () =>
      Effect.succeed({
        environmentId: environment.environmentId,
        endpoint: environment.endpoint,
        status: "online",
        checkedAt: "2026-06-01T00:00:00.000Z",
      }),
    connectEnvironment: () => Effect.die("unused"),
    resetTokenCache: Effect.void,
    ...overrides,
  });
}

function setSession() {
  setManagedRelaySession(registry, {
    accountId: "account-1",
    readClerkToken: () => Promise.resolve("clerk-token"),
  });
}

function clerkToken(expiresAtSeconds: number): string {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
  return `${encode({ alg: "RS256" })}.${encode({ exp: expiresAtSeconds })}.c2lnbmF0dXJl`;
}

describe("createManagedRelayQueryManager", () => {
  afterEach(resetRegistry);

  it.effect("rejects deregistration after the account changes", () =>
    Effect.gen(function* () {
      const unlinkEnvironment = vi.fn(() => Effect.succeed({ ok: true }));
      setSession();

      const error = yield* deregisterManagedRelayEnvironment(registry, {
        accountId: "previous-account",
        environmentId: environment.environmentId,
      }).pipe(
        Effect.provideService(ManagedRelay.ManagedRelayClient, createClient({ unlinkEnvironment })),
        Effect.flip,
      );

      expect(error).toBeInstanceOf(ManagedRelaySessionError);
      expect(unlinkEnvironment).not.toHaveBeenCalled();
    }),
  );

  it.effect("deduplicates concurrent Clerk token reads and reuses the token until JWT expiry", () =>
    Effect.gen(function* () {
      const token = clerkToken(4_102_444_800);
      let resolveToken!: (value: string) => void;
      const readClerkToken = vi.fn(
        () =>
          new Promise<string>((resolve) => {
            resolveToken = resolve;
          }),
      );
      const session = createManagedRelaySession({
        accountId: "account-1",
        readClerkToken,
      });

      const readsFiber = yield* Effect.all([session.readClerkToken(), session.readClerkToken()], {
        concurrency: "unbounded",
      }).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(readClerkToken).toHaveBeenCalledTimes(1);

      resolveToken(token);
      expect(yield* Fiber.join(readsFiber)).toEqual([token, token]);
      expect(yield* session.readClerkToken()).toBe(token);
      expect(readClerkToken).toHaveBeenCalledTimes(1);
    }),
  );

  it.effect("replaces a Clerk token read that has not answered after 4 seconds", () =>
    Effect.gen(function* () {
      const token = clerkToken(4_102_444_800);
      const readClerkToken = vi
        .fn<() => Promise<string | null>>()
        .mockReturnValueOnce(new Promise(() => {}))
        .mockResolvedValue(token);
      const session = createManagedRelaySession({ accountId: "account-1", readClerkToken });

      const readsFiber = yield* Effect.all([session.readClerkToken(), session.readClerkToken()], {
        concurrency: "unbounded",
      }).pipe(Effect.forkChild);
      yield* TestClock.adjust("3999 millis");
      expect(readClerkToken).toHaveBeenCalledTimes(1);

      yield* TestClock.adjust("1 millis");
      expect(yield* Fiber.join(readsFiber)).toEqual([token, token]);
      expect(readClerkToken).toHaveBeenCalledTimes(2);
    }),
  );

  it.effect("fails a Clerk token read that never answers after three tries", () =>
    Effect.gen(function* () {
      const readClerkToken = vi.fn(() => new Promise<string | null>(() => {}));
      const session = createManagedRelaySession({ accountId: "account-1", readClerkToken });

      const readFiber = yield* session.readClerkToken().pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust("12 seconds");

      expect((yield* Fiber.join(readFiber)).message).toBe(
        "Timed out obtaining the MX Connect session token.",
      );
      expect(readClerkToken).toHaveBeenCalledTimes(3);
    }),
  );

  it.effect("updates the token provider without replacing a same-account session", () =>
    Effect.gen(function* () {
      const firstRead = vi.fn(() => Promise.resolve<string | null>(null));
      setManagedRelaySession(registry, {
        accountId: "account-1",
        readClerkToken: firstRead,
      });
      const firstSession = registry.get(managedRelaySessionAtom);
      expect(firstSession).not.toBeNull();
      expect(yield* firstSession!.readClerkToken()).toBeNull();

      const secondRead = vi.fn(() => Promise.resolve<string | null>("refreshed-token"));
      setManagedRelaySession(registry, {
        accountId: "account-1",
        readClerkToken: secondRead,
      });

      expect(registry.get(managedRelaySessionAtom)).toBe(firstSession);
      expect(yield* firstSession!.readClerkToken()).toBe("refreshed-token");
      expect(firstRead).toHaveBeenCalledTimes(1);
      expect(secondRead).toHaveBeenCalledTimes(1);
    }),
  );

  it.effect("does not pin a refreshed session to an older pending token read", () =>
    Effect.gen(function* () {
      let resolveFirst!: (token: string) => void;
      setManagedRelaySession(registry, {
        accountId: "account-1",
        readClerkToken: () =>
          new Promise<string>((resolve) => {
            resolveFirst = resolve;
          }),
      });
      const session = registry.get(managedRelaySessionAtom);
      const firstRead = yield* session!.readClerkToken().pipe(Effect.forkChild);
      yield* Effect.yieldNow;

      setManagedRelaySession(registry, {
        accountId: "account-1",
        readClerkToken: () => Promise.resolve("refreshed-token"),
      });

      expect(yield* session!.readClerkToken()).toBe("refreshed-token");
      resolveFirst("older-token");
      expect(yield* Fiber.join(firstRead)).toBe("older-token");
    }),
  );

  it.effect("keeps listed environments fresh across remounts within 10 minutes", () =>
    Effect.gen(function* () {
      let now = 1_700_000_000_000;
      const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
      const tasks: Array<() => void> = [];
      const localRegistry = AtomRegistry.make({
        scheduleTask: (task) => {
          tasks.push(task);
          return () => {};
        },
      });
      const flushTasks = () => {
        while (tasks.length > 0) tasks.shift()!();
      };
      try {
        const listEnvironments = vi.fn(() => Effect.succeed([environment]));
        const runtime = Atom.runtime(
          Layer.succeed(ManagedRelay.ManagedRelayClient, createClient({ listEnvironments })),
        );
        const manager = createManagedRelayQueryManager(runtime);
        const atom = manager.environmentsAtom("account-1");

        localRegistry.set(managedRelaySessionAtom, {
          accountId: "account-1",
          readClerkToken: () => Effect.succeed(clerkToken(4_102_444_800)),
        });

        const unmountFirst = localRegistry.mount(atom);
        flushTasks();
        yield* Effect.yieldNow;
        expect(listEnvironments).toHaveBeenCalledTimes(1);
        unmountFirst();
        flushTasks();

        // Advance past the old 15s staleTime (2 min) but stay inside the new 10m stale window.
        now += 2 * 60_000;
        const unmountSecond = localRegistry.mount(atom);
        flushTasks();
        yield* Effect.yieldNow;
        expect(listEnvironments).toHaveBeenCalledTimes(1);
        unmountSecond();
        flushTasks();

        // Once past the 10m stale window, remounting revalidates in the background.
        now += 9 * 60_000;
        const unmountThird = localRegistry.mount(atom);
        flushTasks();
        yield* Effect.yieldNow;
        expect(listEnvironments).toHaveBeenCalledTimes(2);

        // Explicit refresh always fetches immediately while mounted.
        manager.refreshEnvironments(localRegistry, "account-1");
        flushTasks();
        yield* Effect.yieldNow;
        expect(listEnvironments).toHaveBeenCalledTimes(3);
        unmountThird();
      } finally {
        localRegistry.dispose();
        nowSpy.mockRestore();
      }
    }),
  );
});
