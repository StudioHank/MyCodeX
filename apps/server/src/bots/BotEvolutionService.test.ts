import { assert, it } from "@effect/vitest";
import { BotId, BotSessionId, IsoDateTime } from "@t3tools/contracts";

import type { ReflectionBatch, StoredBotRecord } from "./BotEvolution.ts";
import { buildReflectionPrompt } from "./BotEvolutionService.ts";

function makeBot(): StoredBotRecord {
  const now = IsoDateTime.make("2026-12-29T06:00:00.000Z");
  return {
    id: BotId.make("bot_reflection_prompt"),
    name: "Ethan",
    roleTitle: "Engineer",
    avatarColor: "#3b82f6",
    soul: "Careful full-stack engineer.",
    primaryModel: "codex::gpt-5",
    paused: false,
    workspaceDir: "workspace",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function makeBatch(collaboration: boolean): ReflectionBatch {
  const now = "2026-12-29T06:00:00.000Z";
  return {
    checkpoint: { sessionId: BotSessionId.make("sess_1") },
    source: {},
    messages: [
      {
        id: "msg_1",
        role: "user",
        text: "1. Option A. 2. Notify once replied. 3. Only direct replies.",
      },
    ],
    evidence: [
      {
        id: "msg_1",
        createdAt: now,
        text: "1. Option A. 2. Notify once replied. 3. Only direct replies.",
      },
    ],
    collaboration,
  };
}

it("buildReflectionPrompt excludes single-feature decisions while keeping reusable rules", () => {
  for (const collaboration of [false, true]) {
    const prompt = buildReflectionPrompt(makeBot(), makeBatch(collaboration));
    const instructions = prompt.slice(0, prompt.lastIndexOf("\n{"));

    assert.include(instructions, "across features and tasks");
    assert.include(instructions, "general preferences");
    assert.include(instructions, "working style");
    assert.include(instructions, "aesthetic taste");
    assert.include(instructions, "collaboration or addressing conventions");
    assert.include(instructions, "correction rules");

    assert.include(instructions, "single-feature design decisions");
    assert.include(instructions, "option selections");
    assert.include(instructions, "interaction specs");
    assert.include(instructions, "requirement sign-offs");
    assert.include(instructions, "one-off implementation details");
    assert.include(instructions, "do not belong in long-term memory");

    if (collaboration) {
      assert.include(instructions, "This is collaboration evidence.");
    } else {
      assert.include(instructions, "Require exact quotations from user messages as evidence.");
    }
  }
});
