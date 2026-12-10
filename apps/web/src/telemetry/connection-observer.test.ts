import { describe, expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { validateEvent } from "@doriface/telemetry-schema";
import { DeviceNotPairedError } from "../connection/connect.ts";
import type { ConnectionState } from "../connection/store.ts";
import { observeConnectionTelemetry } from "./connection-observer.ts";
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
      drop: { code: 4404, byClient: false },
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
          "omo.resumed": false,
          "omo.latency_ms": 180,
          "omo.kex": "hybrid",
        },
      },
      {
        name: "omo.doriterm_session_closed",
        attrs: {
          "omo.close_category": "host_offline",
          "omo.transport": "relay",
          "omo.duration_s": 12,
        },
      },
      {
        name: "omo.doriterm_session_connected",
        attrs: {
          "omo.is_reconnect": true,
          "omo.transport": "local",
          "omo.resumed": false,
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
          "omo.close_category": "client_closed",
          "omo.transport": "local",
          "omo.duration_s": 5,
        },
      },
      {
        name: "omo.doriterm_connect_failed",
        attrs: { "omo.failure": "network", "omo.attempt": 1, "omo.final": true, "omo.manual_retry": false },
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

  test("a drop's close category comes from the store's drop: the client's own close, or none known", () => {
    const store = fakeConnectionStore({ phase: "unconfigured" });
    const categories: unknown[] = [];
    const unsubscribe = observeConnectionTelemetry(
      store,
      (name, attrs) => {
        if (name === "omo.doriterm_session_closed") categories.push(attrs["omo.close_category"]);
      },
      () => 0,
    );
    const fakeConn = {} as HcConnection;
    const open: ConnectionState = { phase: "open", connection: fakeConn, path: "relay" };
    const failed = { phase: "failed", error: new Error("x"), retryInMs: 250, retryAt: 250, stale: fakeConn } as const;

    store.emit(open);
    store.emit({ ...failed, drop: { code: undefined, byClient: true } });
    store.emit({ ...open });
    store.emit({ ...failed, drop: { code: 4409, byClient: false } });
    store.emit({ ...open });
    store.emit({ ...failed });
    unsubscribe();

    expect(categories).toEqual(["client_closed", "uplink_replaced", "network_error"]);
  });

  test("a failure streak reports its first failure, a failure after Retry, and the last; the first session is the first ever", () => {
    const store = fakeConnectionStore({ phase: "unconfigured" });
    const events: EmittedEvent[] = [];
    let retried = false;
    let sessions = 0;
    const unsubscribe = observeConnectionTelemetry(
      store,
      (name, attrs) => void events.push({ name, attrs }),
      () => 0,
      {
        freshInstall: true,
        takeManualRetry: () => {
          const pressed = retried;
          retried = false;
          return pressed;
        },
        sessionOpened: () => void (sessions += 1),
      },
    );
    const offline = Object.assign(new Error("host gone"), { code: 4404 });
    const failed = (retryInMs: number | null) =>
      ({ phase: "failed", error: offline, retryInMs, retryAt: retryInMs, stale: null }) as const;

    store.emit({ phase: "connecting", attempt: 0, stale: null });
    store.emit(failed(1_000));
    store.emit({ phase: "connecting", attempt: 1, stale: null });
    store.emit(failed(2_000));
    retried = true;
    store.emit({ phase: "connecting", attempt: 2, stale: null });
    store.emit(failed(4_000));
    store.emit({ phase: "connecting", attempt: 3, stale: null });
    store.emit({ phase: "open", connection: {} as HcConnection, path: "relay" });
    store.emit({ phase: "connecting", attempt: 0, stale: null });
    store.emit({ ...failed(null), error: new DeviceNotPairedError() });
    unsubscribe();

    const failures = events.filter((event) => event.name === "omo.doriterm_connect_failed").map((event) => event.attrs);
    expect(failures).toEqual([
      {
        "omo.failure": "host_offline",
        "omo.attempt": 1,
        "omo.final": false,
        "omo.manual_retry": false,
        "omo.is_first_connect": true,
      },
      {
        "omo.failure": "host_offline",
        "omo.attempt": 3,
        "omo.final": false,
        "omo.manual_retry": true,
        "omo.is_first_connect": true,
      },
      {
        "omo.failure": "device_not_paired",
        "omo.attempt": 1,
        "omo.final": true,
        "omo.manual_retry": false,
        "omo.is_first_connect": false,
      },
    ]);
    const connected = events.find((event) => event.name === "omo.doriterm_session_connected");
    expect(connected?.attrs["omo.is_first_session"]).toBe(true);
    expect(sessions).toBe(1);
    for (const event of events) {
      expect(
        validateEvent(event.name, { ...event.attrs, "log.record.uid": crypto.randomUUID(), "omo.traffic": "test" }).ok,
      ).toBe(true);
    }
  });
});

test("a session or an outage that began before consent reports no length after it", () => {
  let clock = 10_000;
  const store = fakeConnectionStore({ phase: "unconfigured" });
  const consentListeners = new Set<() => void>();
  let allowed = false;
  const events: EmittedEvent[] = [];
  const stop = observeConnectionTelemetry(
    store,
    (name, attrs) => void events.push({ name, attrs }),
    () => clock,
    {
      consent: {
        allowed: () => allowed,
        subscribe: (listener) => (consentListeners.add(listener), () => void consentListeners.delete(listener)),
      },
    },
  );
  const optIn = (): void => {
    allowed = true;
    consentListeners.forEach((listener) => listener());
  };
  const conn = {} as HcConnection;
  store.emit({ phase: "connecting", attempt: 0, stale: null });
  store.emit({ phase: "open", connection: conn, path: "relay", connectMs: 100 });
  // An hour in the session before opting in, then a minute after.
  clock += 3_600_000;
  optIn();
  clock += 60_000;
  store.emit({
    phase: "failed",
    error: new Error("drop"),
    retryInMs: 250,
    retryAt: clock + 250,
    stale: conn,
    drop: { code: 4404, byClient: false },
  });
  // A consented outage: its recovery is reported.
  clock += 2_000;
  store.emit({ phase: "connecting", attempt: 1, stale: conn });
  store.emit({ phase: "open", connection: conn, path: "relay", connectMs: 100 });
  stop();
  const closed = events.find((event) => event.name === "omo.doriterm_session_closed");
  expect(closed?.attrs).not.toHaveProperty(["omo.duration_s"]);
  const reconnected = events.find((event) => event.name === "omo.doriterm_session_reconnected");
  expect(reconnected?.attrs).toMatchObject({ "omo.recovery_ms": 2_000, "omo.attempt_count": 2 });
});

test("an outage that began before consent is not reported as a recovery after it", () => {
  let clock = 10_000;
  const store = fakeConnectionStore({ phase: "unconfigured" });
  const consentListeners = new Set<() => void>();
  let allowed = true;
  const events: EmittedEvent[] = [];
  const stop = observeConnectionTelemetry(
    store,
    (name, attrs) => void events.push({ name, attrs }),
    () => clock,
    {
      consent: {
        allowed: () => allowed,
        subscribe: (listener) => (consentListeners.add(listener), () => void consentListeners.delete(listener)),
      },
    },
  );
  const flip = (to: boolean): void => {
    allowed = to;
    consentListeners.forEach((listener) => listener());
  };
  const conn = {} as HcConnection;
  store.emit({ phase: "connecting", attempt: 0, stale: null });
  store.emit({ phase: "open", connection: conn, path: "relay", connectMs: 100 });
  flip(false);
  store.emit({
    phase: "failed",
    error: new Error("drop"),
    retryInMs: 250,
    retryAt: clock + 250,
    stale: conn,
    drop: { code: 4404, byClient: false },
  });
  clock += 600_000;
  store.emit({ phase: "connecting", attempt: 7, stale: conn });
  flip(true);
  clock += 1_000;
  store.emit({ phase: "open", connection: conn, path: "relay", connectMs: 100 });
  stop();
  // The reconnect itself is a consented session_connected; the outage behind it began before consent.
  expect(events.map((event) => event.name)).toEqual([
    "omo.doriterm_session_connected",
    "omo.doriterm_session_closed",
    "omo.doriterm_session_connected",
  ]);
});
