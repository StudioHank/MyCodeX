import type { TraceRecord, TraceSink } from "@t3tools/shared/observability";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export class BrowserTraceCollector extends Context.Service<
  BrowserTraceCollector,
  {
    readonly record: (records: ReadonlyArray<TraceRecord>) => Effect.Effect<void>;
  }
>()("t3/observability/BrowserTraceCollector") {}

const SLOW_BROWSER_SPAN_MS = 250;

function shouldRecordBrowserSpan(record: TraceRecord): boolean {
  if (record.type !== "otlp-span") return true;
  if (record.durationMs >= SLOW_BROWSER_SPAN_MS) return true;
  if (record.events.length > 0) return true;
  if (
    record.status?.code !== undefined &&
    record.status.code !== "OK" &&
    record.status.code !== "UNSET"
  ) {
    return true;
  }
  return record.spanId.endsWith("00");
}

/** @public */
export const make = (sink: TraceSink): BrowserTraceCollector["Service"] =>
  BrowserTraceCollector.of({
    record: Effect.fnUntraced(function* (records) {
      yield* Effect.sync(() => {
        for (const record of records) {
          if (shouldRecordBrowserSpan(record)) {
            sink.push(record);
          }
        }
      });
    }),
  });

export const layer = (sink: TraceSink) => Layer.succeed(BrowserTraceCollector, make(sink));
