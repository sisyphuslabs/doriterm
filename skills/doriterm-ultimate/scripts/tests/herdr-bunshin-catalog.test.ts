import { describe, expect, test } from "bun:test";
import { catalogEntry, effectOf, EXTENSION_OPS, NATIVE_OPS } from "../src/bunshin/catalog.ts";

const exposed = (exposure: string): readonly string[] =>
  NATIVE_OPS.filter((entry) => entry.exposure === exposure).map((entry) => entry.op);

describe("the catalog matches bunshin's operation registry", () => {
  test("every registry op is listed once", () => {
    const names = NATIVE_OPS.map((entry) => entry.op);

    expect(names).toHaveLength(27);
    expect(new Set(names).size).toBe(names.length);
  });

  test("only the artifact broker is hub-http; artifact.transfer.serve is invoked on a machine", () => {
    expect(exposed("hub-http")).toEqual([
      "artifact.put",
      "artifact.get",
      "artifact.transfer.ticket",
    ]);
    expect(exposed("agent-to-hub")).toEqual(["capability.manifest"]);
    expect(catalogEntry("artifact.transfer.serve")).toEqual({
      op: "artifact.transfer.serve",
      effect: "mutate",
      exposure: "invoke",
      disruption: "none",
    });
  });

  test("the read ops are the ones bunshin marks read", () => {
    expect(NATIVE_OPS.filter((entry) => entry.effect === "read").map((entry) => entry.op)).toEqual([
      "echo",
      "wait_for_command",
      "fs.read",
      "fs.stat",
      "fs.list",
      "fs.glob",
      "fs.grep",
      "doctor.report",
      "capability.manifest",
      "process.info",
      "bridge.list",
      "bridge.probe",
      "artifact.get",
    ]);
  });

  test("only agent.restart disrupts anything", () => {
    expect(NATIVE_OPS.filter((entry) => entry.disruption !== "none")).toEqual([
      { op: "agent.restart", effect: "mutate", exposure: "invoke", disruption: "agent" },
    ]);
  });

  test("a name the registry lacks counts as a mutation; fs.edit is this SDK's own", () => {
    expect(effectOf("no.such.op")).toBe("mutate");
    expect(effectOf("fs.stat")).toBe("read");
    expect(EXTENSION_OPS.map((entry) => entry.op)).toEqual(["fs.edit"]);
  });
});
