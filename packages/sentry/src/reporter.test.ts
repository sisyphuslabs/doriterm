import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  type CrashReporter,
  type CrashReportingState,
  createCrashReporter,
  fatalExceptionHandlers,
  type SentryBuild,
} from "./reporter.ts";
import { EventEmitter } from "node:events";
import { type InstallIdStore, MemoryInstallIdStore } from "@doriface/telemetry";

const DSN = "https://publickey@o1.ingest.us.sentry.io/42";
const BUILD: SentryBuild = {
  dsn: DSN,
  production: true,
  release: "doriterm@0.1.30",
  environment: "production",
  surface: "web",
};
const ALLOWED: CrashReportingState = { featureEnabled: true, sentryAllowed: true, crashIdAllowed: true };
const REPORTS_ON: CrashReportingState = { featureEnabled: true, sentryAllowed: true, crashIdAllowed: false };
const SECRET = "OPENAI_API_KEY=sk-live-0123456789abcdefghijklmnop";

interface Sent {
  readonly url: string;
  readonly body: string;
}

let sent: Sent[];
let globalCalls: number;
let realFetch: typeof globalThis.fetch;
let reporters: CrashReporter[];

beforeEach(() => {
  sent = [];
  globalCalls = 0;
  reporters = [];
  realFetch = globalThis.fetch;
  // Any request the SDK made on its own, around the injected fetch, would land here.
  globalThis.fetch = Object.assign(
    async (): Promise<Response> => {
      globalCalls += 1;
      return new Response(null, { status: 200 });
    },
    { preconnect: realFetch.preconnect },
  );
});

afterEach(async () => {
  await Promise.all(reporters.map((each) => each.stop()));
  globalThis.fetch = realFetch;
});

const spyFetch = async (url: string, init: RequestInit): Promise<Response> => {
  sent.push({ url, body: await new Response(init.body).text() });
  return new Response(null, { status: 200 });
};

function reporter(
  options: { build?: Partial<SentryBuild>; env?: Record<string, string>; crashIds?: InstallIdStore } = {},
): CrashReporter {
  const created = createCrashReporter({
    build: { ...BUILD, ...options.build },
    env: options.env ?? {},
    crashIds: options.crashIds ?? new MemoryInstallIdStore(),
    fetch: spyFetch,
  });
  reporters.push(created);
  return created;
}

async function captureAndFlush(target: CrashReporter): Promise<void> {
  target.capture(new Error(`boom ${SECRET}`));
  await target.flush();
}

describe("zero network before opt-in", () => {
  test("nothing is sent before any consent state arrives", async () => {
    const target = reporter();
    await captureAndFlush(target);
    expect(target.running).toBe(false);
    expect(sent).toEqual([]);
    expect(globalCalls).toBe(0);
  });

  const blocked: readonly [string, CrashReportingState, Partial<SentryBuild>, Record<string, string>][] = [
    ["consent unset or declined", { featureEnabled: true, sentryAllowed: false, crashIdAllowed: false }, {}, {}],
    ["the feature flag off", { featureEnabled: false, sentryAllowed: true, crashIdAllowed: false }, {}, {}],
    ["a development build", ALLOWED, { production: false }, {}],
    ["a build without a DSN", ALLOWED, { dsn: undefined }, {}],
    ["DORITERM_DISABLE_SENTRY=1", ALLOWED, {}, { DORITERM_DISABLE_SENTRY: "1" }],
    ["DORITERM_DISABLE_TELEMETRY=1", ALLOWED, {}, { DORITERM_DISABLE_TELEMETRY: "1" }],
    ["DO_NOT_TRACK=1", ALLOWED, {}, { DO_NOT_TRACK: "1" }],
    ["a CI run", ALLOWED, {}, { CI: "true" }],
    ["an E2E run", ALLOWED, {}, { PLAYWRIGHT_TEST: "1" }],
  ];
  for (const [name, state, build, env] of blocked) {
    test(`nothing is sent with ${name}`, async () => {
      const target = reporter({ build, env });
      target.apply(state);
      await captureAndFlush(target);
      expect(target.running).toBe(false);
      expect(sent).toEqual([]);
      expect(globalCalls).toBe(0);
    });
  }
});

describe("after opt-in", () => {
  test("an error goes to the DSN's ingest endpoint as one scrubbed event and nothing else", async () => {
    const target = reporter();
    target.apply(ALLOWED);
    await captureAndFlush(target);
    expect(sent.length).toBe(1);
    expect(new URL(sent[0]?.url ?? "").origin + new URL(sent[0]?.url ?? "").pathname).toBe(
      "https://o1.ingest.us.sentry.io/api/42/envelope/",
    );
    const body = sent[0]?.body ?? "";
    expect(body).not.toContain("sk-live-0123456789abcdefghijklmnop");
    expect(body).toContain('"surface":"web"');
    const itemTypes = body.split("\n").flatMap((line) => (line.startsWith('{"type"') ? [JSON.parse(line).type] : []));
    expect(itemTypes).toEqual(["event"]);
    expect(globalCalls).toBe(0);
  });
});

describe("zero network after opt-out", () => {
  test("nothing is sent once crash reports are turned off", async () => {
    const target = reporter();
    target.apply(ALLOWED);
    target.apply({ featureEnabled: true, sentryAllowed: false, crashIdAllowed: false });
    await captureAndFlush(target);
    expect(target.running).toBe(false);
    expect(sent).toEqual([]);
  });

  test("an error from while it was on is sent; nothing captured after the opt-out is", async () => {
    const target = reporter();
    target.apply(ALLOWED);
    target.capture(new Error("while on"));
    target.apply({ featureEnabled: true, sentryAllowed: false, crashIdAllowed: false });
    target.capture(new Error("after off"));
    await target.flush();
    expect(sent.map(({ body }) => body.includes("while on"))).toEqual([true]);
    expect(sent.some(({ body }) => body.includes("after off"))).toBe(false);
    expect(globalCalls).toBe(0);
  });

  test("the surface's crash handlers are installed only while reporting runs", async () => {
    const installs: string[] = [];
    const target = createCrashReporter({
      build: BUILD,
      env: {},
      crashIds: new MemoryInstallIdStore(),
      fetch: spyFetch,
      handlers: (report) => {
        installs.push("install");
        void report(new Error("from a handler"));
        return () => installs.push("uninstall");
      },
    });
    reporters.push(target);
    expect(installs).toEqual([]);
    target.apply(ALLOWED);
    await target.flush();
    target.apply({ featureEnabled: true, sentryAllowed: false, crashIdAllowed: false });
    expect(installs).toEqual(["install", "uninstall"]);
    expect(sent.length).toBe(1);
  });
});

const eventsOf = (): readonly Record<string, unknown>[] =>
  sent.flatMap(({ body }) =>
    body
      .split("\n")
      .flatMap((line) => (line.includes('"exception"') ? [JSON.parse(line) as Record<string, unknown>] : [])),
  );

const usersOf = (): unknown[] => eventsOf().map((event) => event["user"]);

describe("the install's id for crash reports", () => {
  const OFF: CrashReportingState = { featureEnabled: true, sentryAllowed: false, crashIdAllowed: false };

  test("an existing opted-in install sends no user until a yes, then exactly { id }, and none after declined", async () => {
    const crashIds = new MemoryInstallIdStore();
    const leftover = crashIds.readOrCreate();
    const target = reporter({ crashIds });
    target.apply(REPORTS_ON);
    expect(crashIds.read()).toBeUndefined();
    target.capture(new Error("before yes"));
    await target.flush();
    expect(eventsOf().length).toBe(1);
    expect("user" in (eventsOf()[0] ?? {})).toBe(false);

    // The same reporter, with no restart, carries exactly the new id after a yes.
    target.apply({ ...REPORTS_ON, crashIdAllowed: true });
    target.capture(new Error("after yes"));
    await target.flush();
    const id = crashIds.read();
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(id).not.toBe(leftover);
    expect(usersOf()).toEqual([undefined, { id }]);

    // A decline stops the id and removes it; a later yes makes a new one, still in the same client.
    target.apply(REPORTS_ON);
    expect(crashIds.read()).toBeUndefined();
    target.capture(new Error("after declined"));
    await target.flush();
    expect(usersOf()).toEqual([undefined, { id }, undefined]);

    target.apply({ ...REPORTS_ON, crashIdAllowed: true });
    target.capture(new Error("yes again"));
    await target.flush();
    const next = crashIds.read();
    expect(next).toMatch(/^[0-9a-f]{64}$/);
    expect(next).not.toBe(id);
    expect(usersOf()).toEqual([undefined, { id }, undefined, { id: next }]);
  });

  test("is made with the first report, stays the same, and is the only thing said about the person", async () => {
    const crashIds = new MemoryInstallIdStore();
    const target = reporter({ crashIds });
    target.apply(OFF);
    expect(crashIds.read()).toBeUndefined();
    target.apply(ALLOWED);
    expect(crashIds.read()).toBeUndefined();
    target.capture(new Error("first"));
    target.capture(new TypeError("second"));
    await target.flush();
    const id = crashIds.read();
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(usersOf()).toEqual([{ id }, { id }]);
  });

  test("is deleted when crash reports are turned off, and a later yes starts with a new one", async () => {
    const crashIds = new MemoryInstallIdStore();
    const target = reporter({ crashIds });
    target.apply(ALLOWED);
    await captureAndFlush(target);
    const first = crashIds.read();
    target.apply(OFF);
    await captureAndFlush(target);
    expect(crashIds.read()).toBeUndefined();
    target.apply(ALLOWED);
    await captureAndFlush(target);
    expect(crashIds.read()).toBeDefined();
    expect(crashIds.read()).not.toBe(first);
  });

  test("does not come back with a report that was on its way when crash reports were turned off", async () => {
    const crashIds = new MemoryInstallIdStore();
    const target = reporter({ crashIds });
    target.apply(ALLOWED);
    target.capture(new Error("while on"));
    target.apply(OFF);
    await target.flush();
    expect(sent.length).toBe(1);
    expect(crashIds.read()).toBeUndefined();
  });

  test("left from an earlier run is deleted at the start when crash reports are off", () => {
    const crashIds = new MemoryInstallIdStore();
    crashIds.readOrCreate();
    reporter({ crashIds }).apply(OFF);
    expect(crashIds.read()).toBeUndefined();
  });
});

describe("fatalExceptionHandlers", () => {
  test("a second exception during the flush is logged only: one report, one exit, after the first report ends", async () => {
    const events = new EventEmitter();
    const reports: unknown[] = [];
    const exits: number[] = [];
    const logged: unknown[] = [];
    const { promise: pending, resolve: finish } = Promise.withResolvers<void>();
    const uninstall = fatalExceptionHandlers(
      events,
      (code) => exits.push(code),
      (error) => logged.push(error),
    )((error) => {
      reports.push(error);
      return pending;
    });
    events.emit("uncaughtException", new Error("first"));
    events.emit("uncaughtException", new Error("during the flush"));
    expect(reports.map(String)).toEqual(["Error: first"]);
    expect(logged.map(String)).toEqual(["Error: first", "Error: during the flush"]);
    expect(exits).toEqual([]);
    finish();
    await pending;
    await Promise.resolve();
    expect(exits).toEqual([1]);
    uninstall();
    expect(events.listenerCount("uncaughtException")).toBe(0);
  });
});
