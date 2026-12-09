import { describe, expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { ConnectionState } from "../connection/store.ts";
import { observeConnectionTelemetry } from "./runtime.ts";
import type { TelemetryAttributes } from "@doriface/telemetry";

interface EmittedEvent {
  readonly name: string;
  readonly attrs: TelemetryAttributes;
}

function fakeConnectionStore(initial: ConnectionState) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get state() {
      return state;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(next: ConnectionState) {
      state = next;
      for (const listener of listeners) listener();
    },
  };
}

describe("observeConnectionTelemetry", () => {
  test("tracks connected, closed, and reconnected transitions matching T1 schema with zero PII", () => {
    let clock = 10_000;
    const store = fakeConnectionStore({ phase: "unconfigured" });
    const events: EmittedEvent[] = [];
    const unsubscribe = observeConnectionTelemetry(
      store,
      (name, attrs) => {
        events.push({ name, attrs });
      },
      () => clock,
    );
    const fakeConn = {} as HcConnection;

    store.emit({ phase: "connecting", attempt: 0, stale: null });
    store.emit({ phase: "open", connection: fakeConn, path: "relay", connectMs: 180, kex: "hybrid" });
    clock += 12_000;
    store.emit({
      phase: "failed",
      error: new Error("secret host /Users/alice failed"),
      retryInMs: 250,
      retryAt: clock + 250,
      stale: fakeConn,
    });
    clock += 500;
    store.emit({ phase: "connecting", attempt: 2, stale: fakeConn });
    clock += 800;
    store.emit({ phase: "open", connection: fakeConn, path: "loopback", connectMs: 800 });
    clock += 5_000;
    store.emit({ phase: "connecting", attempt: 5, stale: fakeConn });
    clock += 1_000;
    store.emit({
      phase: "failed",
      error: new Error("host revoked token=supersecret"),
      retryInMs: null,
      retryAt: null,
      stale: null,
    });
    unsubscribe();

    expect(events).toEqual([
      {
        name: "omo.doriterm_session_connected",
        attrs: {
          "omo.is_reconnect": false,
          "omo.transport": "relay",
          "omo.latency_ms": 180,
          "omo.kex": "hybrid",
        },
      },
      {
        name: "omo.doriterm_session_closed",
        attrs: {
          "omo.close_category": "network_error",
          "omo.transport": "relay",
          "omo.duration_s": 12,
        },
      },
      {
        name: "omo.doriterm_session_connected",
        attrs: {
          "omo.is_reconnect": true,
          "omo.transport": "local",
          "omo.latency_ms": 800,
        },
      },
      {
        name: "omo.doriterm_session_reconnected",
        attrs: {
          "omo.attempt_count": 3,
          "omo.outcome": "success",
          "omo.transport": "local",
          "omo.recovery_ms": 1300,
        },
      },
      {
        name: "omo.doriterm_session_closed",
        attrs: {
          "omo.close_category": "network_error",
          "omo.transport": "local",
          "omo.duration_s": 5,
        },
      },
      {
        name: "omo.doriterm_session_reconnected",
        attrs: {
          "omo.attempt_count": 6,
          "omo.outcome": "failed",
          "omo.transport": "local",
          "omo.recovery_ms": 1000,
        },
      },
    ]);
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("alice");
    expect(serialized).not.toContain("supersecret");
  });
});
