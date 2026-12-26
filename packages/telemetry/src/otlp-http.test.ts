import { describe, expect, test } from "bun:test";
import { encodeOtlpLogsJson } from "./otlp-json.ts";
import { postOtlpLogs, registerInstallKey, requestForget, type HttpFetch } from "./http-transport.ts";

const VALID_ID = "0123456789abcdef".repeat(4);
const VALID_HASH = "fedcba9876543210".repeat(4);

describe("OTLP/HTTP transport and /v1/forget wire protocol", () => {
  test("encodes OTLP/JSON logs without body and with int64 decimal strings", () => {
    const body = encodeOtlpLogsJson({
      resource: {
        "service.name": "doriterm",
        "omo.ci": false,
        "omo.schema.version": 1,
      },
      scope: { name: "doriterm", version: "0.1.38" },
      records: [
        {
          timeMs: 1_700_000_000_000,
          eventName: "omo.doriterm_host_started",
          attributes: {
            "log.record.uid": "550e8400-e29b-41d4-a716-446655440000",
            "omo.traffic": "product",
            "omo.launch_mode": "standalone",
          },
        },
      ],
    });
    const parsed: unknown = JSON.parse(new TextDecoder().decode(body));
    expect(typeof parsed).toBe("object");
    const root = parsed !== null && typeof parsed === "object" ? parsed : {};
    const resourceLogs = Reflect.get(root, "resourceLogs");
    expect(Array.isArray(resourceLogs)).toBe(true);
    const group = Array.isArray(resourceLogs) ? resourceLogs[0] : undefined;
    const resource = typeof group === "object" && group !== null ? Reflect.get(group, "resource") : undefined;
    const resAttrs =
      typeof resource === "object" && resource !== null ? Reflect.get(resource, "attributes") : undefined;
    expect(resAttrs).toContainEqual({ key: "omo.schema.version", value: { intValue: "1" } });
    expect(resAttrs).toContainEqual({ key: "omo.ci", value: { boolValue: false } });
    const scopeLogs = typeof group === "object" && group !== null ? Reflect.get(group, "scopeLogs") : undefined;
    const firstScope = Array.isArray(scopeLogs) ? scopeLogs[0] : undefined;
    const records =
      typeof firstScope === "object" && firstScope !== null ? Reflect.get(firstScope, "logRecords") : undefined;
    const record = Array.isArray(records) ? records[0] : undefined;
    expect(typeof record === "object" && record !== null ? Reflect.get(record, "timeUnixNano") : undefined).toBe(
      "1700000000000000000",
    );
    expect(typeof record === "object" && record !== null ? Reflect.get(record, "eventName") : undefined).toBe(
      "omo.doriterm_host_started",
    );
    expect(typeof record === "object" && record !== null ? Reflect.get(record, "body") : "present").toBeUndefined();
  });

  test("registers an install key and retries transient 429/503 responses with virtual sleep", async () => {
    const requests: { url: string; headers: Headers; body: string }[] = [];
    const sleeps: number[] = [];
    let logCalls = 0;

    const fakeFetch: HttpFetch = async (url, init) => {
      const headers = new Headers(init.headers);
      const raw =
        typeof init.body === "string"
          ? init.body
          : init.body instanceof Uint8Array
            ? new TextDecoder().decode(init.body)
            : "";
      requests.push({ url, headers, body: raw });
      if (url.endsWith("/v1/register")) {
        return new Response(JSON.stringify({ key: `v1.doriterm.${VALID_HASH}.A.${"a".repeat(43)}` }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      logCalls += 1;
      if (logCalls === 1) {
        return new Response(JSON.stringify({ code: 8, message: "rate_limited" }), {
          status: 429,
          headers: { "retry-after": "2", "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
    };

    const reg = await registerInstallKey({
      endpoint: "https://t.omo.dev",
      product: "doriterm",
      installHash: VALID_HASH,
      fetch: fakeFetch,
      timeoutMs: 5_000,
    });
    expect(reg.kind).toBe("ok");
    if (reg.kind !== "ok") return;

    const payload = encodeOtlpLogsJson({
      resource: { "service.name": "doriterm" },
      scope: { name: "doriterm", version: "0.1.38" },
      records: [{ timeMs: 1_700_000_000_000, eventName: "omo.doriterm_host_started", attributes: {} }],
    });

    const outcome = await postOtlpLogs({
      endpoint: "https://t.omo.dev",
      ingestKey: reg.key,
      body: payload,
      fetch: fakeFetch,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0,
      now: () => 1_700_000_000_000,
      timeoutMs: 5_000,
    });

    expect(outcome.kind).toBe("accepted");
    expect(sleeps).toEqual([2_000]);
    expect(requests.filter((r) => r.url === "https://t.omo.dev/v1/logs")).toHaveLength(2);
    expect(requests[1]?.headers.get("x-omo-ingest-key")).toBe(reg.key);
    expect(requests[1]?.headers.get("content-type")).toBe("application/json");
  });

  test("a reply whose body never ends is given up at the request's deadline", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) =>
        new Response(new ReadableStream({ start: (body) => body.enqueue(new TextEncoder().encode("{")) }), {
          status: request.url.endsWith("/v1/forget") ? 202 : 200,
        }),
    });
    const common = { endpoint: server.url.origin, fetch, timeoutMs: 50 };
    try {
      expect(await registerInstallKey({ ...common, product: "doriterm", installHash: VALID_HASH })).toMatchObject({
        kind: "unavailable",
      });
      expect(await requestForget({ ...common, installId: VALID_ID })).toEqual({ kind: "scheduled", deadlineDays: 30 });
      const sent = await postOtlpLogs({
        ...common,
        ingestKey: "k",
        body: new TextEncoder().encode("{}"),
        sleep: async () => {},
        random: () => 0,
        now: () => 1_000,
      });
      expect(sent.kind).toBe("accepted");
    } finally {
      await server.stop(true);
    }
  });

  test("stops immediately when beforeAttempt reports withdrawn mid-retry", async () => {
    let attempts = 0;
    const outcome = await postOtlpLogs({
      endpoint: "https://t.omo.dev",
      ingestKey: "k",
      body: new TextEncoder().encode("{}"),
      fetch: async () => {
        attempts += 1;
        return new Response("", { status: 503 });
      },
      sleep: async () => {},
      random: () => 0,
      now: () => 1_000,
      timeoutMs: 5_000,
      beforeAttempt: () => (attempts === 0 ? "send" : "withdrawn"),
    });
    expect(outcome.kind).toBe("withdrawn");
    expect(attempts).toBe(1);
  });

  test("requestForget posts install_id to /v1/forget and refuses malformed ids before fetch", async () => {
    let called = 0;
    const bad = await requestForget({
      endpoint: "https://t.omo.dev",
      installId: "not-hex",
      fetch: async () => {
        called += 1;
        return new Response("", { status: 202 });
      },
      timeoutMs: 5_000,
    });
    expect(bad.kind).toBe("invalid_install_id");
    expect(called).toBe(0);

    let sentBody = "";
    const ok = await requestForget({
      endpoint: "https://t.omo.dev",
      installId: VALID_ID,
      fetch: async (url, init) => {
        expect(url).toBe("https://t.omo.dev/v1/forget");
        sentBody = await new Response(init.body).text();
        return new Response(JSON.stringify({ status: "scheduled", deadline_days: 30 }), {
          status: 202,
          headers: { "content-type": "application/json" },
        });
      },
      timeoutMs: 5_000,
    });
    expect(ok).toEqual({ kind: "scheduled", deadlineDays: 30 });
    expect(JSON.parse(sentBody)).toEqual({ install_id: VALID_ID });
  });
});
