import { describe, expect, test } from "bun:test";
import { HubTransportError } from "../src/bunshin/errors.ts";
import { POLICY_DOC, POLICY_WRITE_ATTEMPTS, policyStore } from "../src/bunshin/policy-store.ts";
import { coreError, hasCode } from "../src/errors.ts";
import { hcClient } from "../src/hc/client.ts";
import { rawOf, text, type Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";

type Doc = { version: number; value: unknown };

// hc's doc.get and doc.set as the core keeps them: per machine and name, a version that moves on
// every write, and `conflict` for a write that names an old version.
const docCore = () => {
  const docs = new Map<string, Doc>();
  const sent: { readonly method: string; readonly params: Raw }[] = [];
  let racers = 0;
  const docOf = (params: Raw): Doc => {
    const key = `${text(params, "on") ?? "local"}/${text(params, "name") ?? ""}`;
    const doc = docs.get(key) ?? { version: 0, value: null };
    docs.set(key, doc);
    return doc;
  };
  const rpc: Rpc = async (method, params = {}) => {
    sent.push({ method, params });
    const doc = docOf(params);
    if (method === "doc.get") return { version: doc.version, value: doc.value };
    if (method !== "doc.set") throw coreError("hc_error", `no ${method}`);
    if (racers > 0) {
      racers -= 1;
      doc.version += 1;
      doc.value = { alias: "someone-else" };
    }
    if (params["version"] !== doc.version) throw coreError("conflict", "document version moved");
    doc.value = params["value"];
    doc.version += 1;
    return { version: doc.version };
  };
  return {
    hc: hcClient(rpc),
    sent,
    stored: (on: string, name = POLICY_DOC): Doc | undefined => docs.get(`${on}/${name}`),
    put: (on: string, value: unknown): void => {
      docs.set(`${on}/${POLICY_DOC}`, { version: 4, value });
    },
    raceNextWrites: (count: number): void => {
      racers = count;
    },
  };
};

describe("the policy lives on the device, in an hc document", () => {
  test("a document never written reads as an empty policy", async () => {
    const core = docCore();

    expect(await policyStore(core.hc, "box").get()).toEqual({});
    expect(core.sent).toEqual([{ method: "doc.get", params: { name: POLICY_DOC, on: "box" } }]);
  });

  test("set replaces the whole policy on that machine and answers what was saved", async () => {
    const core = docCore();
    const store = policyStore(core.hc, "box");

    await store.set({ tags: ["gpu"], alias: "first" });
    const saved = await store.set({ pathAppend: ["/opt/bin"] });

    expect(saved).toEqual({ pathAppend: ["/opt/bin"] });
    expect(await store.get()).toEqual({ pathAppend: ["/opt/bin"] });
    expect(core.stored("box")?.value).toEqual({ pathAppend: ["/opt/bin"] });
    expect(core.stored("local")).toBeUndefined();
  });

  test("this core's own policy is written without `on`", async () => {
    const core = docCore();

    await policyStore(core.hc, undefined).set({ alias: "me" });

    expect(core.stored("local")?.value).toEqual({ alias: "me" });
  });

  test("a write that loses a version race reads again and retries", async () => {
    const core = docCore();
    core.raceNextWrites(2);

    const saved = await policyStore(core.hc, "box").set({ alias: "mine" });

    expect(saved).toEqual({ alias: "mine" });
    expect(core.stored("box")?.value).toEqual({ alias: "mine" });
    expect(core.sent.filter((each) => each.method === "doc.set")).toHaveLength(3);
  });

  test("a write that keeps losing gives up after its attempts with the core's conflict", async () => {
    const core = docCore();
    core.raceNextWrites(POLICY_WRITE_ATTEMPTS);

    const failed = await policyStore(core.hc, "box")
      .set({ alias: "mine" })
      .catch((error: unknown) => error);

    expect(hasCode(failed, "conflict")).toBe(true);
    expect(core.sent.filter((each) => each.method === "doc.set")).toHaveLength(
      POLICY_WRITE_ATTEMPTS,
    );
  });

  test("an invalid policy is refused before anything is written", async () => {
    const core = docCore();

    const refused = await policyStore(core.hc, "box")
      .set({ tags: ["NO"] })
      .catch((error: unknown) => error);

    expect(refused).toMatchObject({ name: "HubTransportError", code: "invalid_tags" });
    expect(core.sent).toEqual([]);
  });

  test("a stored document that is not a policy reads as bunshin's invalid response", async () => {
    const core = docCore();
    core.put("box", { alias: 7 });

    const failed = await policyStore(core.hc, "box")
      .get()
      .catch((error: unknown) => error);

    expect(failed).toBeInstanceOf(HubTransportError);
    expect(rawOf(failed)["code"]).toBe("invalid_policy_response");
  });
});
