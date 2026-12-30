import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type { BotGroupsSnapshot } from "@t3tools/contracts";

import * as ServerConfig from "../config.ts";
import { BotService } from "./BotService.ts";
import { botTestSqlLayer } from "./BotTestSqlLayer.ts";

const makeLayer = (baseDir: string) => {
  const serverConfigLayer = ServerConfig.layerTest(baseDir, baseDir).pipe(
    Layer.provide(NodeServices.layer),
  );
  return BotService.layer.pipe(
    Layer.provideMerge(botTestSqlLayer.pipe(Layer.provide(serverConfigLayer))),
    Layer.provideMerge(serverConfigLayer),
    Layer.provideMerge(NodeCrypto.layer),
    Layer.provideMerge(NodeServices.layer),
  );
};

it.effect(
  "manages bot groups with validation, reordering, batch assign, and non-destructive disband",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-groups-test-" });
      yield* Effect.gen(function* () {
        const bots = yield* BotService;
        const alpha = (yield* bots.upsert({ name: "Alpha", soul: "A", primaryModel: "m1" })).bot;
        const beta = (yield* bots.upsert({ name: "Beta", soul: "B", primaryModel: "m1" })).bot;
        const gamma = (yield* bots.upsert({ name: "Gamma", soul: "G", primaryModel: "m1" })).bot;

        const initial = yield* bots.subscribeGroups().pipe(Stream.runHead);
        assert.deepStrictEqual(initial._tag, "Some");
        if (initial._tag === "Some") {
          assert.deepStrictEqual(initial.value, { initialized: false, groups: [] });
        }

        // Create two groups with trimmed names and duplicate rejection (case-insensitive)
        const g1 = yield* bots.changeGroups({
          type: "create",
          name: "  研发组  ",
          initialBotIds: [alpha.id],
        });
        assert.strictEqual(g1.snapshot.initialized, true);
        assert.strictEqual(g1.snapshot.groups.length, 1);
        assert.strictEqual(g1.snapshot.groups[0]!.name, "研发组");
        assert.deepStrictEqual(g1.snapshot.groups[0]!.botIds, [alpha.id]);
        const devGroupId = g1.createdGroupId!;

        const dupCreate = yield* bots
          .changeGroups({ type: "create", name: "研发组" })
          .pipe(Effect.exit);
        assert.strictEqual(dupCreate._tag, "Failure");

        const g2 = yield* bots.changeGroups({ type: "create", name: "Team Ops" });
        const opsGroupId = g2.createdGroupId!;
        const dupCase = yield* bots
          .changeGroups({ type: "create", name: "team ops" })
          .pipe(Effect.exit);
        assert.strictEqual(dupCase._tag, "Failure");

        // Rename with duplicate rejection
        const dupRename = yield* bots
          .changeGroups({ type: "rename", groupId: opsGroupId, name: "研发组" })
          .pipe(Effect.exit);
        assert.strictEqual(dupRename._tag, "Failure");

        const renamed = yield* bots.changeGroups({
          type: "rename",
          groupId: opsGroupId,
          name: "运维组",
        });
        assert.strictEqual(renamed.snapshot.groups[1]!.name, "运维组");

        // Move up/down and reorder
        const movedUp = yield* bots.changeGroups({
          type: "move",
          groupId: opsGroupId,
          direction: "up",
        });
        assert.deepStrictEqual(
          movedUp.snapshot.groups.map((g) => g.id),
          [opsGroupId, devGroupId],
        );

        const reordered = yield* bots.changeGroups({
          type: "reorder",
          groupIds: [devGroupId],
        });
        assert.deepStrictEqual(
          reordered.snapshot.groups.map((g) => g.id),
          [devGroupId, opsGroupId],
        );

        // Assign & batchAssign (each bot belongs to at most one group)
        const batch = yield* bots.changeGroups({
          type: "batchAssign",
          groupId: opsGroupId,
          botIds: [alpha.id, beta.id],
        });
        assert.deepStrictEqual(batch.snapshot.groups[0]!.botIds, []);
        assert.deepStrictEqual(batch.snapshot.groups[1]!.botIds, [alpha.id, beta.id]);

        const assignedGamma = yield* bots.changeGroups({
          type: "assign",
          botId: gamma.id,
          groupId: devGroupId,
        });
        assert.deepStrictEqual(assignedGamma.snapshot.groups[0]!.botIds, [gamma.id]);

        // Removing a bot removes its membership from groups cleanly
        yield* bots.remove({ id: gamma.id });
        const afterBotDelete = yield* bots.subscribeGroups().pipe(Stream.runHead);
        assert.strictEqual(afterBotDelete._tag, "Some");
        if (afterBotDelete._tag === "Some") {
          assert.deepStrictEqual(afterBotDelete.value.groups[0]!.botIds, []);
        }

        // Disbanding a group NEVER deletes bots or conversations
        yield* bots.changeGroups({ type: "delete", groupId: opsGroupId });
        const afterDisband = yield* bots.list;
        assert.strictEqual(afterDisband.bots.length, 2);
        assert.isTrue(afterDisband.bots.some((b) => b.id === alpha.id));
        assert.isTrue(afterDisband.bots.some((b) => b.id === beta.id));
      }).pipe(Effect.provide(makeLayer(baseDir)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "migrates legacy local groups once when server is uninitialized and never overwrites after init or full delete",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-groups-mig-" });
      yield* Effect.gen(function* () {
        const bots = yield* BotService;
        const alpha = (yield* bots.upsert({ name: "Alpha", soul: "A", primaryModel: "m1" })).bot;
        const beta = (yield* bots.upsert({ name: "Beta", soul: "B", primaryModel: "m1" })).bot;

        const first = yield* bots.changeGroups({
          type: "migrateIfEmpty",
          groups: [
            { id: "grp_legacy_1", name: "产品组", botIds: [alpha.id, beta.id] },
            { id: "grp_legacy_dup", name: "产品组", botIds: [beta.id] },
            { id: "grp_legacy_2", name: "空组", botIds: [] },
          ],
        });
        assert.strictEqual(first.migrated, true);
        assert.strictEqual(first.snapshot.initialized, true);
        assert.deepStrictEqual(
          first.snapshot.groups.map((g) => ({ id: g.id, name: g.name, botIds: g.botIds })),
          [
            { id: "grp_legacy_1", name: "产品组", botIds: [alpha.id, beta.id] },
            { id: "grp_legacy_2", name: "空组", botIds: [] },
          ],
        );

        // Delete all groups — initialized must stay true so a stale client never resurrects them.
        yield* bots.changeGroups({ type: "delete", groupId: "grp_legacy_1" });
        yield* bots.changeGroups({ type: "delete", groupId: "grp_legacy_2" });

        const second = yield* bots.changeGroups({
          type: "migrateIfEmpty",
          groups: [{ id: "grp_stale", name: "旧本地组", botIds: [alpha.id] }],
        });
        assert.strictEqual(second.migrated, false);
        assert.strictEqual(second.snapshot.initialized, true);
        assert.deepStrictEqual(second.snapshot.groups, []);
      }).pipe(Effect.provide(makeLayer(baseDir)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("syncs two concurrent group subscribers without broadcasting full bot list", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-groups-sync-" });
    yield* Effect.gen(function* () {
      const bots = yield* BotService;
      const alpha = (yield* bots.upsert({ name: "Alpha", soul: "A", primaryModel: "m1" })).bot;

      const listUpdates: number[] = [];
      const listInitial = yield* Deferred.make<void>();
      const desktopInitial = yield* Deferred.make<void>();
      const webInitial = yield* Deferred.make<void>();
      const desktopEvents: BotGroupsSnapshot[] = [];
      const webEvents: BotGroupsSnapshot[] = [];

      const listFiber = yield* bots.subscribeList().pipe(
        Stream.take(2),
        Stream.runForEach(() =>
          Effect.gen(function* () {
            listUpdates.push(1);
            if (listUpdates.length === 1) yield* Deferred.succeed(listInitial, undefined);
          }),
        ),
        Effect.forkScoped,
      );
      const desktopFiber = yield* bots.subscribeGroups().pipe(
        Stream.take(2),
        Stream.runForEach((snapshot) =>
          Effect.gen(function* () {
            desktopEvents.push(snapshot);
            if (desktopEvents.length === 1) yield* Deferred.succeed(desktopInitial, undefined);
          }),
        ),
        Effect.forkScoped,
      );
      const webFiber = yield* bots.subscribeGroups().pipe(
        Stream.take(2),
        Stream.runForEach((snapshot) =>
          Effect.gen(function* () {
            webEvents.push(snapshot);
            if (webEvents.length === 1) yield* Deferred.succeed(webInitial, undefined);
          }),
        ),
        Effect.forkScoped,
      );

      yield* Effect.all([
        Deferred.await(listInitial),
        Deferred.await(desktopInitial),
        Deferred.await(webInitial),
      ]);

      yield* bots.changeGroups({
        type: "create",
        name: "同步研发组",
        initialBotIds: [alpha.id],
      });

      yield* Effect.all([Fiber.join(desktopFiber), Fiber.join(webFiber)]);
      assert.strictEqual(desktopEvents.length, 2);
      assert.strictEqual(webEvents.length, 2);
      assert.deepStrictEqual(desktopEvents[1], webEvents[1]);
      assert.strictEqual(desktopEvents[1]!.groups[0]!.name, "同步研发组");
      assert.deepStrictEqual(desktopEvents[1]!.groups[0]!.botIds, [alpha.id]);
      // Only the initial snapshot should have arrived on subscribeList; group mutations must never push full bot lists.
      assert.strictEqual(listUpdates.length, 1);
      yield* Fiber.interrupt(listFiber);
    }).pipe(Effect.provide(makeLayer(baseDir)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
