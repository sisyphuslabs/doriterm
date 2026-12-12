import { describe, expect, test } from "bun:test";
import { bitsKey, History } from "../src/view/chain.ts";
import { Dag, type Rec } from "../src/view/dag.ts";
import { Engine } from "../src/view/engine.ts";
import { Reach } from "../src/view/reach.ts";
import { Shared } from "../src/view/shared.ts";
import { accusers, accusers0 } from "../src/view/standing.ts";
import { supportAt, verdict, voters } from "../src/view/testimony.ts";
import { ack, admit, found, name, revoke, type Draft, withChainNumbers } from "./fixtures/records.ts";

describe("mesh view hotpath invariants", () => {
  test("Shared.memo and Shared.before cache undefined without re-evaluating", () => {
    const shared = new Shared(new History());
    const store = new Map<string, unknown>();
    let memoCalls = 0;
    expect(
      Shared.memo(store, "k", () => {
        memoCalls++;
        return undefined;
      }),
    ).toBeUndefined();
    expect(
      Shared.memo(store, "k", () => {
        memoCalls++;
        return undefined;
      }),
    ).toBeUndefined();
    expect(memoCalls).toBe(1);

    let beforeCalls = 0;
    expect(
      shared.before("f", () => {
        beforeCalls++;
        return undefined;
      }),
    ).toBeUndefined();
    expect(
      shared.before("f", () => {
        beforeCalls++;
        return undefined;
      }),
    ).toBeUndefined();
    expect(beforeCalls).toBe(1);
  });

  test("Shared.growing returns empty when source is empty and tracks later appends", () => {
    const shared = new Shared(new History());
    const source: string[] = [];
    const tests: string[] = [];
    const first = shared.growing("g", source, (id) => {
      tests.push(id);
      return id.startsWith("a");
    });
    expect(first).toEqual([]);
    expect(tests).toEqual([]);

    source.push("b0", "a1");
    const second = shared.growing("g", source, (id) => {
      tests.push(id);
      return id.startsWith("a");
    });
    expect(second).toEqual(["a1"]);
    expect(tests).toEqual(["b0", "a1"]);

    source.push("a2");
    const third = shared.growing("g", source, (id) => {
      tests.push(id);
      return id.startsWith("a");
    });
    expect(third).toEqual(["a1", "a2"]);
    expect(tests).toEqual(["b0", "a1", "a2"]);
  });

  test("Shared.ackStatuses resets on context change or missing id, and prunes invalidated acks", () => {
    const shared = new Shared(new History());
    const s1 = shared.ackStatuses("c1", ["r0", "r1"], () => () => true);
    s1.set("r1", "eff");
    const s2 = shared.ackStatuses("c1", ["r0", "r1", "r2"], () => (ackId) => ackId !== "r1");
    expect(s2).toBe(s1);
    expect(s2.has("r1")).toBe(false);
    // Missing r0 restarts even under the same context.
    s2.set("r2", "eff");
    const s3 = shared.ackStatuses("c1", ["r1", "r2"], () => () => true);
    expect(s3).not.toBe(s2);
    expect(s3.size).toBe(0);
    // Different context restarts.
    s3.set("r2", "eff");
    const s4 = shared.ackStatuses("c2", ["r1", "r2"], () => () => true);
    expect(s4).not.toBe(s3);
    expect(s4.size).toBe(0);
  });

  test("Reach caches consecutive inPast queries safely across append and handles boundary indices", () => {
    const reach = new Reach();
    reach.append("r0", []);
    reach.append("r1", ["r0"]);
    reach.append("r2", ["r1"]);
    expect(reach.inPast("r0", "r0")).toBe(false);
    expect(reach.inPast("r0", "r1")).toBe(false);
    expect(reach.inPast("r2", "r0")).toBe(true);
    expect(reach.inPast("r2", "r1")).toBe(true);
    expect(reach.inPast("r2", "missing")).toBe(false);
    expect(reach.inPast("missing", "r0")).toBe(false);
    // append() must drop the whole cached query, so an empty `of` cannot reuse r1's row.
    const fresh = new Reach();
    fresh.append("r0", []);
    fresh.append("r1", ["r0"]);
    expect(fresh.inPast("r1", "r0")).toBe(true);
    fresh.append("r2", ["r1"]);
    expect(fresh.inPast("", "r0")).toBe(false);
    // Append new records past 32 bits and query immediately.
    let prev = "r2";
    for (let i = 3; i < 40; i++) {
      const id = `r${i}`;
      reach.append(id, [prev]);
      prev = id;
    }
    expect(reach.inPast("r39", "r0")).toBe(true);
    expect(reach.inPast("r39", "r32")).toBe(true);
    expect(reach.inPast("r39", "r39")).toBe(false);
    expect(reach.inPastAt("r39", 31)).toBe(true);
    expect(reach.inPastAt("r39", 39)).toBe(false);
    const c0 = reach.common("r0", "r39");
    expect([c0.size, c0.has("r0")]).toEqual([0, false]);
    const cu = reach.common("r39", "missing");
    expect([cu.size, cu.has("r0")]).toEqual([0, false]);
  });

  test("History deduplicates prev/revokes, tracks maximalRelevant, and formats unsigned bitsKey", () => {
    const h = new History();
    h.append({ id: "f", by: "K0", n: 1, prev: [] }, true, []);
    h.append({ id: "a1", by: "K0", n: 2, prev: ["f", "f"] }, false, ["K1", "K1"]);
    h.append({ id: "a2", by: "K0", n: 3, prev: ["a1"] }, false, ["K1", "K2", "K1"]);
    expect(h.revoking("K1")).toEqual(["a1", "a2"]);
    expect(h.revoking("K2")).toEqual(["a2"]);
    expect(h.relevantHeads("a2")).toEqual(["f"]);
    expect(h.maximalRelevant([])).toEqual([]);
    expect(h.maximalRelevant(["a1", "a2"])).toEqual(["f"]);

    const bits = new Uint32Array([0, 0x8000_0001, 0]);
    expect(bitsKey(new Uint32Array(0))).toBe("");
    expect(bitsKey(new Uint32Array(4))).toBe("");
    expect(bitsKey(bits)).toBe("1.2147483649");
  });

  test("standing and testimony caches invalidate if shared History grows and handle mutual witnesses", () => {
    const drafts: Draft[] = [
      found("f", "K0"),
      admit("a1", "K0", "K1", ["f"]),
      admit("a2", "K0", "K2", ["a1"]),
      admit("a3", "K0", "K3", ["a2"]),
      name("n1", "K1", "K1", ["a3"], "k1-a"),
    ];
    const base = withChainNumbers(drafts);
    const history = new History();
    const e1 = new Engine(new Dag(base, history));
    const S1 = e1.dag.all();
    expect(accusers0(e1, S1, "n1")).toEqual([]);
    expect(() => accusers0(e1, S1, "nonexistent")).toThrow();

    // Grow the shared history via a second DAG with a concurrent revoke and mutual witnesses.
    const grown: readonly Rec[] = withChainNumbers([
      ...drafts,
      revoke("v1", "K0", ["K1"], ["a3"]),
      ack("k2_both", "K2", ["n1", "v1"]),
      ack("k3_v", "K3", ["v1"]),
    ]);
    const e2 = new Engine(new Dag(grown, history));
    const S2 = e2.dag.all();
    expect(accusers(e2, S2, "n1")).toEqual(["v1"]);
    expect(accusers0(e1, S1, "n1")).toEqual([]);

    const pool = voters(e2, "v1", "n1", 1);
    expect(pool).toEqual(["K2", "K3"]);
    // K2 saw both (counts for neither), K3 saw only v1 (votes for v1).
    expect(supportAt(e2, S2, "n1", "v1", pool, 1, accusers)).toBe(0);
    expect(supportAt(e2, S2, "v1", "n1", pool, 1, accusers)).toBe(1);
    expect(verdict(e2, S2, "v1", "n1", 1, accusers)).toBe("defeated");
  });
});
