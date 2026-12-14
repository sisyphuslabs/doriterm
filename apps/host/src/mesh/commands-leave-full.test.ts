import { afterAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { hashOf, MAX_OPEN_RECORDS, meshIdOf, signRecord, type Signed } from "@doriface/mesh";
import { benchRecords, commandBench, removeBenches } from "../testing/mesh-commands-bench.ts";
import { machine, signPubOf } from "../testing/mesh-history.ts";

afterAll(removeBenches);

/** a's bench, its open log filled by f's acks: signing and merging 3840 records is setup, not what the test checks. */
const full = (() => {
  const a = machine("a"),
    f = machine("f");
  const bench = commandBench(a);
  bench.mesh.admit(a, f);
  bench.ready();
  const records = benchRecords(bench);
  const found = records[0];
  if (found === undefined) throw new Error("the bench has no found record");
  const mesh = meshIdOf(found);
  const fill: Signed[] = [];
  let head = hashOf(records.at(-1) ?? found);
  for (let n = 1000; records.length + fill.length < MAX_OPEN_RECORDS; n++) {
    const ack = signRecord({ v: 2, mesh, type: "ack", by: signPubOf(f), n, prev: [head] }, f.identity.sign.secretKey);
    fill.push(ack);
    head = hashOf(ack);
  }
  bench.mesh.store.merge(fill);
  return bench;
})();

test("a full open log still lets this host leave: it signs nothing the log would refuse and prints the revoke", async () => {
  expect(benchRecords(full)).toHaveLength(MAX_OPEN_RECORDS);
  expect(await full.commands.leave()).toMatchObject({
    signed: false,
    confirmed: [],
    revokeCommand: "doriface-host mesh revoke a",
  });
  expect(full.pushed).toEqual([]);
  expect(existsSync(join(full.dir, "mesh.json"))).toBe(false);
});
