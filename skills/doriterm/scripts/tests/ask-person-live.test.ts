import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { connect, type Doriterm } from "../sdk.ts";
import { askApi } from "../src/ask-person.ts";
import { hcRpc, type Rpc } from "../src/rpc.ts";
import { askWindow } from "./support/ask-window.ts";
import { hcBinary, startLiveHc, type LiveHc } from "./support/live-hc.ts";

describe.skipIf(hcBinary() === null)("dt.ask against a real hc", () => {
  let core: LiveHc | undefined;
  let dt: Doriterm | undefined;
  beforeAll(async () => {
    core = await startLiveHc();
    dt = connect({ hc: { socket: core.socket }, home: core.home });
  });
  afterAll(async () => {
    await dt?.close();
    await core?.stop();
  });

  test("hc's own document event ends the wait with the press", async () => {
    if (dt === undefined || core === undefined) throw new Error("no live core");
    const rpc = hcRpc({ socket: core.socket });
    await dt.ask.person("Ship it?", ["Ship", "Wait"], { key: "live" });
    const card = await askWindow(rpc, "Phone").show("live");
    const looked = Promise.withResolvers<void>();
    const watched: Rpc = async (method, params) => {
      const reply = await rpc(method, params);
      if (method === "doc.get") looked.resolve();
      return reply;
    };

    const { wait } = askApi({ rpc: watched, caller: undefined, events: dt.events });
    const waiting = wait("live", { timeoutSeconds: 8 });
    await looked.promise;
    await card.press("Ship");

    expect(await waiting).toMatchObject({ state: "answered", choice: "Ship", first: true });
  });
});
