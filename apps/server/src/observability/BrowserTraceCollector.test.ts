import { describe, expect, it } from "@effect/vitest";
import type { OtlpTraceRecord, TraceRecord, TraceSink } from "@t3tools/shared/observability";
import * as Effect from "effect/Effect";

import { make } from "./BrowserTraceCollector.ts";

function makeOtlpSpan(overrides: Partial<OtlpTraceRecord> = {}): OtlpTraceRecord {
  return {
    type: "otlp-span",
    name: "EnvironmentRegistry.getEntry",
    kind: "internal",
    traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    spanId: "bbbbbbbbbbbbbb01",
    sampled: true,
    startTimeUnixNano: "1000000",
    endTimeUnixNano: "2000000",
    durationMs: 1,
    attributes: {},
    events: [],
    links: [],
    resourceAttributes: {},
    scope: { attributes: {} },
    status: { code: "OK" },
    ...overrides,
  };
}

describe("BrowserTraceCollector", () => {
  it.effect(
    "drops fast routine browser spans while keeping slow, error, event, and sampled spans",
    () =>
      Effect.gen(function* () {
        const pushed: TraceRecord[] = [];
        const sink: TraceSink = {
          filePath: "test.trace.ndjson",
          push: (record) => {
            pushed.push(record);
          },
          flush: Effect.void,
          flushSync: () => {},
          close: () => Effect.void,
        };
        const collector = make(sink);

        const routine = makeOtlpSpan({
          name: "routine",
          spanId: "bbbbbbbbbbbbbb01",
          durationMs: 5,
        });
        const slow = makeOtlpSpan({ name: "slow", spanId: "bbbbbbbbbbbbbb02", durationMs: 250 });
        const errored = makeOtlpSpan({
          name: "error",
          spanId: "bbbbbbbbbbbbbb03",
          durationMs: 2,
          status: { code: "ERROR", message: "boom" },
        });
        const withEvent = makeOtlpSpan({
          name: "event",
          spanId: "bbbbbbbbbbbbbb04",
          durationMs: 2,
          events: [{ name: "retry", timeUnixNano: "1500000", attributes: {} }],
        });
        const sampled = makeOtlpSpan({
          name: "sampled",
          spanId: "bbbbbbbbbbbbbb00",
          durationMs: 1,
        });

        yield* collector.record([routine, slow, errored, withEvent, sampled]);

        expect(pushed.map((entry) => entry.name)).toEqual(["slow", "error", "event", "sampled"]);
      }),
  );
});
