import { describe, expect, test } from "bun:test";
import { hasCode } from "../src/errors.ts";
import { HC_METHODS, hcClient } from "../src/hc/client.ts";
import { isResultOf, mismatch, resultMismatch } from "../src/hc/result-check.ts";
import type { Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";

const discovering =
  (methods: readonly string[], calls: [string, Raw][] = []): Rpc =>
  (method, params = {}) => {
    calls.push([method, params]);
    if (method === "rpc.discover") {
      return Promise.resolve({
        info: { version: "0.2.0" },
        methods: methods.map((name) => ({ name })),
      });
    }
    return Promise.resolve({ echoed: method });
  };

const STATUS = {
  core: { id: "c1", name: "lab" },
  version: "0.1.21",
  pid: 12,
  uptime_ms: 5,
  holders: [],
  live: 1,
  finished: 0,
  installed_by: null,
};

describe("what the running core supports", () => {
  test("a generated method the running core lacks is not supported", async () => {
    const hc = hcClient(discovering(["hello", "terminal.next"]));

    expect(await hc.supports("terminal.run")).toBe(false);
    expect(await hc.supports("terminal.next")).toBe(true);
    expect(await hc.coverage()).toMatchObject({
      running: "0.2.0",
      added: ["terminal.next"],
      removed: expect.arrayContaining(["terminal.run"]),
    });
  });

  test("a core that adds the chunked put calls shows no drift, and each is a typed function", async () => {
    const put = [
      "terminal.put_begin",
      "terminal.put_chunk",
      "terminal.put_finish",
      "terminal.put_abort",
    ];
    const hc = hcClient(discovering([...HC_METHODS.filter((name) => !put.includes(name)), ...put]));

    expect((await hc.coverage()).added).toEqual([]);
    expect(
      put.map((name) => typeof Reflect.get(hc.terminal, name.slice("terminal.".length))),
    ).toEqual(["function", "function", "function", "function"]);
  });

  test("a method the generated client does not know is callable and returned unchecked", async () => {
    const calls: [string, Raw][] = [];
    const hc = hcClient(discovering([], calls));

    expect(await hc.callAny("terminal.next", { n: 1 })).toEqual({ echoed: "terminal.next" });
    expect(calls).toEqual([["terminal.next", { n: 1 }]]);
  });
});

describe("a typed call", () => {
  test("returns a reply that fits and refuses one that does not as bad_reply, naming the mismatch", async () => {
    const { pid: _pid, ...noPid } = STATUS;
    const answering =
      (reply: Raw): Rpc =>
      () =>
        Promise.resolve(reply);

    const fits = await hcClient(answering(STATUS)).server.status();
    const refused = await hcClient(answering(noPid))
      .server.status()
      .catch((error: unknown) => error);

    expect(fits.core.name).toBe("lab");
    expect(hasCode(refused, "bad_reply") ? refused.message : "not refused").toBe(
      "hc server.status: result.pid is missing",
    );
  });
});

describe("checking a reply against hc's schema", () => {
  test("a reply that fits, with null where the schema allows it and fields it does not name", () => {
    expect(isResultOf("server.status", STATUS)).toBe(true);
    expect(isResultOf("server.status", { ...STATUS, brand_new: { x: 1 } })).toBe(true);
  });

  test("the first mismatch is named: a missing field, a wrong type, a nested one", () => {
    const { pid: _pid, ...noPid } = STATUS;

    expect(resultMismatch("server.status", noPid)).toBe("result.pid is missing");
    expect(resultMismatch("server.status", { ...STATUS, live: "1" })).toBe(
      "result.live should be integer, got string",
    );
    expect(resultMismatch("server.status", { ...STATUS, installed_by: 3 })).toContain(
      "result.installed_by",
    );
    expect(resultMismatch("server.status", { ...STATUS, core: { name: 4 } })).toContain(
      "result.core",
    );
    expect(resultMismatch("server.status", [])).toBe("result should be object, got array");
  });

  test("enum, const, anyOf, oneOf, items and additionalProperties are each held to", () => {
    const state = { enum: ["live", "finished"] };

    expect(mismatch(state, "gone")).toBe('result is "gone", not one of ["live","finished"]');
    expect(mismatch({ const: 2 }, 3)).toBe("result should be 2");
    expect(mismatch({ anyOf: [{ type: "string" }, { type: "null" }] }, null)).toBeUndefined();
    expect(mismatch({ anyOf: [{ type: "string" }, { type: "null" }] }, 1)).toContain(
      "matches none",
    );
    expect(mismatch({ oneOf: [{ type: "integer" }, { type: "number" }] }, 1)).toContain(
      "not exactly one",
    );
    expect(mismatch({ type: "array", items: state }, ["live", 7])).toContain("result[1]");
    expect(mismatch({ type: "object", additionalProperties: { type: "string" } }, { a: 1 })).toBe(
      "result.a should be string, got number",
    );
    expect(mismatch({ $ref: "https://meta.open-rpc.org/" }, 42)).toBeUndefined();
  });
});
